import { HttpException, HttpStatus } from '@nestjs/common';

export function apiError(
  message: string,
  status: HttpStatus = HttpStatus.BAD_REQUEST,
): never {
  throw new HttpException({ error: message }, status);
}
