// BoswellOS two-step sign-in (AGPL-3.0). See docs/boswell/two-step-contract.md.
import { Module } from '@nestjs/common';
import { TokenModule } from '../../core/auth/token.module';
import { TwoStepController } from './two-step.controller';
import { TwoStepRepo } from './two-step.repo';
import { TwoStepService } from './two-step.service';

@Module({
  imports: [TokenModule],
  controllers: [TwoStepController],
  providers: [TwoStepRepo, TwoStepService],
})
export class BoswellTwoStepModule {}
