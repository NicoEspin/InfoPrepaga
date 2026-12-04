import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { PageDto } from './crm.dto';
import {
  PhoneDuplicatesDto,
  ResolveDuplicateDto,
} from './duplicate-review.dto';
import { DuplicateReviewService } from './duplicate-review.service';
import {
  DuplicatePageResponse,
  PendingPageResponse,
  PendingDetailResponse,
  ReviewResolutionResponse,
} from './duplicate-review.responses';

@ApiTags('crm-duplicate-review')
@ApiBearerAuth()
@Roles('ADMIN', 'VENDEDOR')
@Controller('crm')
export class DuplicateReviewController {
  constructor(private readonly reviews: DuplicateReviewService) {}

  @Post('phone-duplicates')
  @Roles('ADMIN')
  @ApiOperation({
    summary:
      'Revisar todas las coincidencias por teléfono antes del alta manual',
  })
  @ApiCreatedResponse({ type: DuplicatePageResponse })
  check(
    @Body() dto: PhoneDuplicatesDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.reviews.check(dto, actor);
  }

  @Get('duplicate-reviews')
  @ApiOperation({
    summary:
      'Consultas pendientes paginadas, con total dentro del alcance del usuario',
  })
  @ApiOkResponse({ type: PendingPageResponse })
  list(@Query() dto: PageDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.reviews.list(dto, actor);
  }

  @Get('duplicate-reviews/:id')
  @ApiOperation({
    summary: 'Comparar la consulta con todas sus coincidencias autorizadas',
  })
  @ApiOkResponse({ type: PendingDetailResponse })
  detail(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() dto: PageDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.reviews.detail(id, dto, actor);
  }

  @Post('duplicate-reviews/:id/resolve')
  @ApiOperation({
    summary: 'Crear, sumar al historial o descartar una consulta revisada',
  })
  @ApiCreatedResponse({ type: ReviewResolutionResponse })
  resolve(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveDuplicateDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.reviews.resolve(id, dto, actor);
  }
}
