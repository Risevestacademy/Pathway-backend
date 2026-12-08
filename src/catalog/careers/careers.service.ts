import {
  ConflictException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma';
import { AnalyticsService } from '../../analytics';
import { DomainException } from '../../common';
import { GetCareersQueryDto } from './dto/get-careers-query.dto';
import {
  CareerStatus,
  Prisma,
  RevisionStatus,
  TargetLevel,
} from '../../generated/prisma/client';
import { DeleteCareerResponseDto } from './dto/delete-career-response.dto';
import { CreateCareerDto } from './dto/create-career.dto';
import { CreateCareerResponseDto } from './dto/create-career-response.dto';
import {
  adminCareerDetailSelect,
  adminCareerListSelect,
  buildAdminCareerWhere,
  toAdminCareerDetail,
} from './admin-career-read';
import { GetAdminCareersQueryDto } from './dto/get-admin-careers-query.dto';
import {
  AdminCareerDetailDto,
  AdminCareerListResponseDto,
} from './dto/admin-career.dto';
import { RetireCareerResponseDto } from './dto/retire-career-response.dto';
import { canRetire, canSave } from './career-status.rules';
import { SaveCareerResponseDto } from './dto/save-career-response.dto';
import { SavedCareerListItemDto } from './dto/saved-career-list-item.dto';
import { CareerListResponseDto } from './dto/career-list-response.dto';
import { CareerDetailResponseDto } from './dto/career-detail-response.dto';
import {
  careerCardSelect,
  careerDetailSelect,
  toCareerCard,
  toCareerDetail,
} from '../careers/mappers/career.mappers';
import { randomUUID } from 'crypto';
import {
  CAREER_SNAPSHOT_SCHEMA_VERSION,
  type CareerSnapshot,
  type CareerSnapshotCareer,
  decodeCursor,
} from '../../revisions';
import {
  atOrOlderThanWhere,
  CAREER_HISTORY_CURSOR,
  careerHistorySessionSelect,
  olderThanWhere,
  publishedSessionsWhere,
  toCareerHistoryPage,
} from './career-history';
import {
  CAREER_HISTORY_DEFAULT_LIMIT,
  CareerHistoryResponseDto,
  GetCareerHistoryQueryDto,
} from './dto/career-history.dto';

type InitialCareerSnapshot = CareerSnapshot & {
  pathway: null;
  steps: [];
  outlook: [];
  resources: [];
};

const initialSnapshot = (
  career: CareerSnapshotCareer,
): InitialCareerSnapshot => ({
  schemaVersion: CAREER_SNAPSHOT_SCHEMA_VERSION,
  career,
  pathway: null,
  steps: [],
  skills: [],
  outlook: [],
  resources: [],
});

const isPrismaError = (error: unknown, code: string) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;

@Injectable()
export class CareersService {
  private readonly logger = new Logger(CareersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly analytics: AnalyticsService,
  ) {}

  async getPublicCareers(
    query: GetCareersQueryDto,
  ): Promise<CareerListResponseDto> {
    const { level, interest } = query;

    const where = {
      status: CareerStatus.PUBLISHED,
      ...(level && { targetLevels: { has: level } }),
      ...(interest && { field: { slug: interest } }),
    };

    // Totals are catalog-wide: all PUBLISHED careers, ignoring filters.
    const totalsWhere = { status: CareerStatus.PUBLISHED };

    const [careers, pathways, topics, resources] = await Promise.all([
      this.prisma.career.findMany({
        where,
        select: careerCardSelect,
        orderBy: { title: 'asc' },
      }),
      this.prisma.career.count({ where: totalsWhere }),
      this.prisma.pathwayStep.count({
        where: { pathway: { career: totalsWhere } },
      }),
      this.prisma.careerResource.count({
        where: { career: totalsWhere },
      }),
    ]);

    return {
      totals: { pathways, topics, resources },
      items: careers.map(toCareerCard),
    };
  }

  async getPublishedCareerById(id: string): Promise<CareerDetailResponseDto> {
    const row = await this.prisma.career.findFirst({
      where: { id, status: CareerStatus.PUBLISHED },
      select: careerDetailSelect,
    });

    if (!row) {
      throw new NotFoundException('Career not found');
    }

    return toCareerDetail(row);
  }

  getTargetLevels(): TargetLevel[] {
    return Object.values(TargetLevel);
  }

  async createCareer(
    dto: CreateCareerDto,
    actorUserId: string,
  ): Promise<CreateCareerResponseDto> {
    const field = await this.prisma.field.findUnique({
      where: { id: dto.fieldId },
      select: { id: true },
    });
    if (!field) this.rejectUnknownField(dto.fieldId, actorUserId);

    await this.assertTitleAndSlugFree(dto, actorUserId);

    const draft: CareerSnapshotCareer = {
      title: dto.title,
      slug: dto.slug,
      description: dto.description,
      roleSummary: dto.roleSummary ?? null,
      fieldId: dto.fieldId,
      targetLevels: dto.targetLevels ?? [],
      exampleActivities: [],
      typicalEducationNote: null,
      certificationsNote: null,
    };

    const careerId = randomUUID();

    let created;
    try {
      created = await this.prisma.career.create({
        data: {
          id: careerId,
          title: draft.title,
          slug: draft.slug,
          description: draft.description,
          roleSummary: draft.roleSummary,
          fieldId: dto.fieldId,
          targetLevels: draft.targetLevels,
          status: CareerStatus.DRAFT,
          version: 1,
          revisions: {
            create: {
              baseVersion: 1,
              snapshot: initialSnapshot(draft),
              createdById: actorUserId,
              contentType: 'CAREER',
              contentId: careerId,
            },
          },
        },
        select: {
          id: true,
          slug: true,
          title: true,
          description: true,
          roleSummary: true,
          fieldId: true,
          targetLevels: true,
          status: true,
          version: true,
          createdAt: true,
          revisions: { select: { id: true, status: true, baseVersion: true } },
        },
      });
    } catch (error) {
      if (isPrismaError(error, 'P2002')) {
        await this.assertTitleAndSlugFree(dto, actorUserId);
      }

      if (isPrismaError(error, 'P2003')) {
        this.rejectUnknownField(dto.fieldId, actorUserId);
      }

      throw error;
    }

    const {
      revisions: [revision],
      ...career
    } = created;

    this.logger.log(
      { careerId: career.id, revisionId: revision.id, actorUserId },
      'Career draft created',
    );

    return { ...career, revision };
  }

  private async assertTitleAndSlugFree(
    { title, slug }: CreateCareerDto,
    actorUserId: string,
  ): Promise<void> {
    const [titleTaken, slugTaken] = await Promise.all([
      this.prisma.career.findFirst({
        where: { title: { equals: title, mode: 'insensitive' } },
        select: { id: true },
      }),
      this.prisma.career.findFirst({
        where: { slug: { equals: slug, mode: 'insensitive' } },
        select: { id: true },
      }),
    ]);

    if (!titleTaken && !slugTaken) return;

    const taken = titleTaken ? 'title' : 'slug';
    const code = titleTaken ? 'CAREER_TITLE_TAKEN' : 'CAREER_SLUG_TAKEN';
    this.logger.warn({ actorUserId, reason: code }, 'Career draft rejected');
    throw new DomainException(
      HttpStatus.CONFLICT,
      code,
      `A career with this ${taken} already exists`,
    );
  }

  private rejectUnknownField(fieldId: string, actorUserId: string): never {
    this.logger.warn(
      { fieldId, actorUserId, reason: 'FIELD_NOT_FOUND' },
      'Career draft rejected',
    );
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      'FIELD_NOT_FOUND',
      'Field not found',
    );
  }

  async deleteCareer(
    id: string,
    actorUserId: string,
  ): Promise<DeleteCareerResponseDto> {
    try {
      await this.prisma.career.delete({
        where: {
          id,
          status: CareerStatus.DRAFT,
          publishedAt: null,
          userPathways: { none: {} },
        },
        select: { id: true },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        return this.rejectDelete(id, actorUserId);
      }
      throw error;
    }

    this.logger.log({ careerId: id, actorUserId }, 'Career deleted');
    this.analytics.capture('career_deleted', actorUserId, { careerId: id });

    return { message: 'Career deleted' };
  }

  private async rejectDelete(id: string, actorUserId: string): Promise<never> {
    const career = await this.prisma.career.findUnique({
      where: { id },
      select: {
        status: true,
        publishedAt: true,
        _count: { select: { userPathways: true } },
      },
    });
    if (!career) {
      throw new NotFoundException('Career not found');
    }

    this.logger.warn(
      {
        careerId: id,
        actorUserId,
        status: career.status,
        everPublished: career.publishedAt !== null,
        savedPathways: career._count.userPathways,
        reason: 'CAREER_HAS_HISTORY',
      },
      'Career delete rejected',
    );
    throw new ConflictException(
      'Only a draft career that was never published or saved can be deleted',
    );
  }

  async listCareersForStaff(
    query: GetAdminCareersQueryDto,
    actorUserId: string,
  ): Promise<AdminCareerListResponseDto> {
    const { page, limit } = query;
    const where = buildAdminCareerWhere(query);

    const [rows, total] = await Promise.all([
      this.prisma.career.findMany({
        where,
        select: adminCareerListSelect,
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.career.count({ where }),
    ]);

    // Per-actor open-draft lookup, batched over the page.
    // `contextType: 'CAREER'` is defensive: a future context type that
    // shares id space can't leak in.
    const careerIds = rows.map((c) => c.id);
    const openDrafts =
      careerIds.length === 0
        ? []
        : await this.prisma.revisionSession.findMany({
            where: {
              createdById: actorUserId,
              status: RevisionStatus.DRAFT,
              contextType: 'CAREER',
              contextId: { in: careerIds },
            },
            select: { contextId: true },
          });
    const openSet = new Set(openDrafts.map((s) => s.contextId));

    return {
      items: rows.map((c) => ({
        id: c.id,
        slug: c.slug,
        title: c.title,
        status: c.status,
        version: c.version,
        updatedAt: c.updatedAt,
        field: c.field,
        hasMyOpenDraft: openSet.has(c.id),
      })),
      total,
      page,
      limit,
    };
  }

  async getCareerForStaff(id: string): Promise<AdminCareerDetailDto> {
    const career = await this.prisma.career.findUnique({
      where: { id },
      select: adminCareerDetailSelect,
    });

    if (!career) {
      throw new NotFoundException('Career not found');
    }

    return toAdminCareerDetail(career);
  }

  // Versions are numbered by their order among the career's published sessions
  async getCareerHistory(
    careerId: string,
    query: GetCareerHistoryQueryDto,
  ): Promise<CareerHistoryResponseDto> {
    const limit = query.limit ?? CAREER_HISTORY_DEFAULT_LIMIT;
    const cursor = query.cursor
      ? decodeCursor(query.cursor, CAREER_HISTORY_CURSOR)
      : null;

    const career = await this.prisma.career.findUnique({
      where: { id: careerId },
      select: { id: true },
    });
    if (!career) throw new NotFoundException('Career not found');

    const published = publishedSessionsWhere(careerId);
    const rows = await this.prisma.revisionSession.findMany({
      where: cursor
        ? {
            AND: [
              published,
              olderThanWhere({
                publishedAt: cursor.submittedAt,
                id: cursor.id,
              }),
            ],
          }
        : published,
      select: careerHistorySessionSelect,
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    const first = rows[0];
    const newestVersion = first
      ? await this.prisma.revisionSession.count({
          where: {
            AND: [
              published,
              atOrOlderThanWhere({
                publishedAt: first.publishedAt!,
                id: first.id,
              }),
            ],
          },
        })
      : 0;

    return toCareerHistoryPage(rows, limit, newestVersion, !cursor);
  }

  async retireCareer(
    id: string,
    actorUserId: string,
  ): Promise<RetireCareerResponseDto> {
    const result = await this.prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<{ status: CareerStatus }[]>`
        SELECT "status"::text AS "status" FROM "Career"
        WHERE "id" = ${id} FOR UPDATE`;
      if (!row) return { failure: 'CAREER_NOT_FOUND' as const };
      if (!canRetire(row.status))
        return { failure: 'CAREER_NOT_PUBLISHED' as const, status: row.status };

      const career = await tx.career.update({
        where: { id },
        data: { status: CareerStatus.RETIRED },
        select: { id: true, status: true, version: true, updatedAt: true },
      });
      return { career };
    });

    if ('failure' in result) {
      this.logger.warn(
        { careerId: id, actorUserId, reason: result.failure },
        'Career retire rejected',
      );
      if (result.failure === 'CAREER_NOT_FOUND')
        throw new NotFoundException('Career not found');
      throw new DomainException(
        HttpStatus.CONFLICT,
        'CAREER_NOT_PUBLISHED',
        'Only a published career can be retired',
        { status: result.status },
      );
    }

    this.logger.log({ careerId: id, actorUserId }, 'Career retired');
    this.analytics.capture('career_status_changed', actorUserId, {
      oldStatus: CareerStatus.PUBLISHED,
      newStatus: CareerStatus.RETIRED,
    });

    return result.career;
  }

  async saveCareer(
    userId: string,
    careerId: string,
  ): Promise<SaveCareerResponseDto> {
    const career = await this.prisma.career.findUnique({
      where: { id: careerId },
      select: { status: true },
    });

    if (career && canSave(career.status)) {
      const { count } = await this.prisma.userCareer.createMany({
        data: [{ userId, careerId }],
        skipDuplicates: true,
      });

      if (count > 0) {
        this.logger.log({ userId, careerId }, 'Career saved');
      }
    }

    const save = career
      ? await this.prisma.userCareer.findUnique({
          where: { userId_careerId: { userId, careerId } },
          select: { savedAt: true },
        })
      : null;

    if (!save) {
      this.logger.warn(
        {
          userId,
          careerId,
          reason: career ? 'CAREER_NOT_PUBLISHED' : 'CAREER_NOT_FOUND',
        },
        'Career save rejected',
      );
      throw new NotFoundException('Career not found');
    }

    return { careerId, savedAt: save.savedAt };
  }

  async unsaveCareer(userId: string, careerId: string): Promise<void> {
    const { count } = await this.prisma.userCareer.deleteMany({
      where: { userId, careerId },
    });

    if (count > 0) {
      this.logger.log({ userId, careerId }, 'Career unsaved');
    }
  }

  async listSavedCareers(userId: string): Promise<SavedCareerListItemDto[]> {
    const saves = await this.prisma.userCareer.findMany({
      where: {
        userId,
        career: {
          status: { in: [CareerStatus.PUBLISHED, CareerStatus.RETIRED] },
        },
      },
      orderBy: [{ savedAt: 'desc' }, { careerId: 'asc' }],
      select: {
        savedAt: true,
        career: {
          select: {
            ...careerCardSelect,
            status: true,
            userPathways: {
              where: { userId, isActive: true },
              select: { id: true },
            },
          },
        },
      },
    });

    return saves.map(({ savedAt, career }) => ({
      ...toCareerCard(career),
      savedAt,
      isActivePathway: career.userPathways.length > 0,
      isRetired: career.status === CareerStatus.RETIRED,
    }));
  }
}
