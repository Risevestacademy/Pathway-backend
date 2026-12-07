import { jest } from '@jest/globals';
import { Test, TestingModule } from '@nestjs/testing';
import type { AuthenticatedUser } from '../../common';
import { CareerStatus, Role } from '../../generated/prisma/client';
import { AdminCareersController } from './admin.controller';
import { CareersService } from './careers.service';
import type { DeleteCareerResponseDto } from './dto/delete-career-response.dto';
import type { CreateCareerDto } from './dto/create-career.dto';
import type { CreateCareerResponseDto } from './dto/create-career-response.dto';
import type { GetAdminCareersQueryDto } from './dto/get-admin-careers-query.dto';
import type {
  AdminCareerDetailDto,
  AdminCareerListResponseDto,
} from './dto/admin-career.dto';
import { RetireCareerResponseDto } from './dto/retire-career-response.dto';
import type {
  CareerHistoryResponseDto,
  GetCareerHistoryQueryDto,
} from './dto/career-history.dto';
import { ROLE_RANK } from '../../common';
import { MIN_ROLE_KEY } from '../../common/decorators/min-role.decorator';

describe('AdminCareersController', () => {
  let controller: AdminCareersController;

  const mockCareersService = {
    deleteCareer:
      jest.fn<
        (id: string, actorUserId: string) => Promise<DeleteCareerResponseDto>
      >(),
    createCareer:
      jest.fn<
        (
          dto: CreateCareerDto,
          actorUserId: string,
        ) => Promise<CreateCareerResponseDto>
      >(),
    listCareersForStaff:
      jest.fn<
        (query: GetAdminCareersQueryDto) => Promise<AdminCareerListResponseDto>
      >(),
    getCareerForStaff: jest.fn<(id: string) => Promise<AdminCareerDetailDto>>(),
    retireCareer:
      jest.fn<
        (id: string, actorUserId: string) => Promise<RetireCareerResponseDto>
      >(),
    getCareerHistory:
      jest.fn<
        (
          careerId: string,
          query: GetCareerHistoryQueryDto,
        ) => Promise<CareerHistoryResponseDto>
      >(),
  };

  const admin: AuthenticatedUser = {
    id: 'admin-1',
    email: 'admin@example.com',
    role: 'ADMIN',
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdminCareersController],
      providers: [{ provide: CareersService, useValue: mockCareersService }],
    }).compile();

    controller = module.get<AdminCareersController>(AdminCareersController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('createCareer', () => {
    it("should pass the body and the actor's id to careersService.createCareer and return its result", async () => {
      const dto: CreateCareerDto = {
        title: 'DevOps Engineer',
        slug: 'devops-engineer',
        fieldId: 'field-1',
        description: 'Automates delivery.',
      };
      const created = {
        id: 'career-1',
        revision: { id: 'revision-1' },
      } as CreateCareerResponseDto;
      mockCareersService.createCareer.mockResolvedValue(created);

      const result = await controller.createCareer(dto, admin);

      expect(mockCareersService.createCareer).toHaveBeenCalledWith(
        dto,
        'admin-1',
      );
      expect(result).toBe(created);
    });
  });

  describe('deleteCareer', () => {
    it("should pass the id and the admin's id to careersService.deleteCareer and return its result", async () => {
      mockCareersService.deleteCareer.mockResolvedValue({
        message: 'Career deleted',
      });

      const result = await controller.deleteCareer('career-1', admin);

      expect(mockCareersService.deleteCareer).toHaveBeenCalledWith(
        'career-1',
        'admin-1',
      );
      expect(result).toEqual({ message: 'Career deleted' });
    });
  });

  describe('getCareer', () => {
    it('should pass the id to careersService.getCareerForStaff and return its result', async () => {
      const career = { id: 'career-1' } as AdminCareerDetailDto;
      mockCareersService.getCareerForStaff.mockResolvedValue(career);

      const result = await controller.getCareer('career-1');

      expect(mockCareersService.getCareerForStaff).toHaveBeenCalledWith(
        'career-1',
      );
      expect(result).toBe(career);
    });
  });

  describe('retireCareer', () => {
    it("should pass the id and the actor's id to careersService.retireCareer and return its result", async () => {
      const retired = {
        id: 'career-1',
        status: 'RETIRED',
      } as RetireCareerResponseDto;
      mockCareersService.retireCareer.mockResolvedValue(retired);

      const result = await controller.retireCareer('career-1', admin);

      expect(mockCareersService.retireCareer).toHaveBeenCalledWith(
        'career-1',
        'admin-1',
      );
      expect(result).toBe(retired);
    });
  });

  describe('getCareerHistory', () => {
    it('passes the career id and query to careersService.getCareerHistory and returns its result', async () => {
      const page: CareerHistoryResponseDto = { versions: [], nextCursor: null };
      const query: GetCareerHistoryQueryDto = { limit: 10, cursor: 'abc' };
      mockCareersService.getCareerHistory.mockResolvedValue(page);

      await expect(
        controller.getCareerHistory('career-1', query),
      ).resolves.toBe(page);
      expect(mockCareersService.getCareerHistory).toHaveBeenCalledWith(
        'career-1',
        query,
      );
    });

    it('is guarded at REVIEWER', () => {
      expect(
        Reflect.getMetadata(
          MIN_ROLE_KEY,
          AdminCareersController.prototype.getCareerHistory,
        ),
      ).toBe(ROLE_RANK[Role.REVIEWER]);
    });
  });
});
