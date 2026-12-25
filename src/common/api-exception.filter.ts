import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';

function defaultMessage(status: number): string {
  if (status === HttpStatus.NOT_FOUND) return 'Endpoint tidak ditemukan.';
  if (status === HttpStatus.PAYLOAD_TOO_LARGE) {
    return 'Data yang dikirim terlalu besar.';
  }
  return 'Periksa kembali data yang dimasukkan.';
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body: unknown = exception.getResponse();
      if (typeof body === 'object' && body !== null && !('message' in body)) {
        response.status(status).json(body);
        return;
      }
      response.status(status).json({ error: defaultMessage(status) });
      return;
    }

    const status =
      typeof exception === 'object' &&
      exception !== null &&
      'status' in exception &&
      typeof (exception as { status?: unknown }).status === 'number'
        ? (exception as { status: number }).status
        : 500;
    if (status >= 400 && status < 500) {
      response.status(status).json({ error: defaultMessage(status) });
      return;
    }

    console.error('Permintaan API gagal', exception);
    response
      .status(HttpStatus.INTERNAL_SERVER_ERROR)
      .json({ error: 'Terjadi kendala pada server. Coba lagi nanti.' });
  }
}
