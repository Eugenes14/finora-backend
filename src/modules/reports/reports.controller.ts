import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import type { PublicUser } from '../../common/contracts';
import { assertUuid } from '../../common/validation';
import { CurrentUser } from '../auth/auth.decorators';
import { AuthGuard } from '../auth/auth.guard';
import { ReportsService } from './reports.service';

@Controller('api/reports')
@UseGuards(AuthGuard)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  async list(@CurrentUser() user: PublicUser) {
    return { reports: await this.reports.ensureMonthlyReports(user.id) };
  }

  @Get(':reportId')
  async getReport(
    @CurrentUser() user: PublicUser,
    @Param('reportId') reportId: string,
  ) {
    assertUuid(reportId, 'Laporan tidak valid.');
    return {
      report: await this.reports.getReport(user.id, reportId.toLowerCase()),
    };
  }

  @Post(':reportId/refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @CurrentUser() user: PublicUser,
    @Param('reportId') reportId: string,
  ) {
    assertUuid(reportId, 'Laporan tidak valid.');
    return {
      report: await this.reports.refreshReport(
        user.id,
        reportId.toLowerCase(),
      ),
    };
  }

  @Get(':reportId/csv')
  async downloadCsv(
    @CurrentUser() user: PublicUser,
    @Param('reportId') reportId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    assertUuid(reportId, 'Laporan tidak valid.');
    const { csv, filename } = await this.reports.buildCsv(
      user.id,
      reportId.toLowerCase(),
    );
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${filename}"`,
    );
    return csv;
  }
}
