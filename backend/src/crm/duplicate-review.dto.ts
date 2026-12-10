import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { CreateLeadDto, PageDto, VersionDto } from './crm.dto';

export class ManualLeadDto extends CreateLeadDto {
  @ApiPropertyOptional({
    description: 'Responsable activo; omitido usa el reparto automático',
  })
  @ValidateIf((_o, v: unknown) => v !== undefined)
  @IsUUID()
  assignedToId?: string;

  @ApiPropertyOptional({
    description: 'Confirmación de las coincidencias revisadas',
  })
  @ValidateIf((_o, v: unknown) => v !== undefined)
  @Matches(/^[a-f0-9]{64}$/)
  reviewToken?: string;
}
export class PhoneDuplicatesDto extends PageDto {
  @ApiProperty() @IsString() @MaxLength(50) phone!: string;
}
export class ResolveDuplicateDto extends VersionDto {
  @ApiProperty({ enum: ['CREATE', 'MERGE', 'DISCARD'] })
  @IsIn(['CREATE', 'MERGE', 'DISCARD'])
  action!: 'CREATE' | 'MERGE' | 'DISCARD';
  @ApiProperty()
  @Matches(/^[a-f0-9]{64}$/)
  reviewToken!: string;
  @ApiPropertyOptional({ description: 'Obligatorio sólo para MERGE' })
  @ValidateIf(
    (o: ResolveDuplicateDto, v: unknown) =>
      o.action === 'MERGE' || v !== undefined,
  )
  @IsUUID()
  leadId?: string;
}
