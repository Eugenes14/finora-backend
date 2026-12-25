import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { ProfileController } from './profile.controller';
import { ProfileService } from './profile.service';

@Module({
  controllers: [AuthController, ProfileController],
  providers: [AuthService, ProfileService, AuthGuard],
  exports: [AuthGuard],
})
export class AuthModule {}
