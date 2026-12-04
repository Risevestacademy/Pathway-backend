import { Controller, Get, Logger, Query, StreamableFile } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../common';
import { DataExportsService } from './data-exports.service';

@ApiTags('Data export')
@Controller('data-exports')
export class DataExportsController {
  private readonly logger = new Logger(DataExportsController.name);

  constructor(private readonly exports: DataExportsService) {}

  @ApiOperation({ summary: 'Download a data export by its single-use token' })
  @ApiQuery({ name: 'token', required: true })
  @ApiResponse({ status: 200, description: 'The export JSON file' })
  @ApiResponse({ status: 404, description: 'Unknown token' })
  @ApiResponse({ status: 410, description: 'Token expired or already used' })
  @Get('download')
  @Public()
  async download(
    @Query('token') token: string | undefined,
  ): Promise<StreamableFile> {
    const { id, file } = await this.exports.claimDownload(token ?? '');
    return new StreamableFile(file, {
      type: 'application/json',
      disposition: `attachment; filename="pathway-export-${id}.json"`,
    });
  }
}
