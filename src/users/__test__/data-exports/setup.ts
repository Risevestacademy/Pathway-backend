import { Logger } from '@nestjs/common';
import { jest } from '@jest/globals';
import { DataExportsService } from '../../../users/data-exports.service';
import {
  createConfigMock,
  createPrismaMock,
  asConfig,
  asPrisma,
  type DataExportPrismaMock,
  type DataExportConfigMock,
} from './mock';

export interface DataExportTestContext {
  service: DataExportsService;
  prisma: DataExportPrismaMock;
  config: DataExportConfigMock;
  logSpy: jest.SpiedFunction<Logger['log']>;
  warnSpy: jest.SpiedFunction<Logger['warn']>;
}

export function setupDataExportService(): DataExportTestContext {
  const prisma = createPrismaMock();
  const config = createConfigMock();
  const service = new DataExportsService(asPrisma(prisma), asConfig(config));

  return {
    service,
    prisma,
    config,
    logSpy: jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {}),
    warnSpy: jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {}),
  };
}

export function teardownDataExportService(ctx: DataExportTestContext): void {
  ctx.logSpy.mockRestore();
  ctx.warnSpy.mockRestore();
  jest.useRealTimers();
}
