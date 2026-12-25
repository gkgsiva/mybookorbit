import { Module } from '@nestjs/common';

import { UserModule } from '../user/user.module';
import { SignupInviteController } from './signup-invite.controller';
import { SignupInviteRepository } from './signup-invite.repository';
import { SignupInviteService } from './signup-invite.service';

/**
 * Fork feature: one shared invite link (/join/<token>). People who sign up through it start
 * suspended and wait in a Pending list on the Users page until an admin approves them.
 * AuthService comes from the global AuthModule.
 */
@Module({
  imports: [UserModule],
  controllers: [SignupInviteController],
  providers: [SignupInviteRepository, SignupInviteService],
})
export class SignupInviteModule {}
