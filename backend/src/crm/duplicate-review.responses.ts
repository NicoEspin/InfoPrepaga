import { ApiProperty } from '@nestjs/swagger';

class ReviewSourceResponse {
  @ApiProperty() name!: string;
}
class ReviewPersonResponse {
  @ApiProperty() id!: string;
  @ApiProperty() email!: string;
  @ApiProperty({ type: String, nullable: true }) firstName!: string | null;
  @ApiProperty({ type: String, nullable: true }) lastName!: string | null;
}
export class DuplicateLeadResponse {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true }) phone!: string | null;
  @ApiProperty({ type: String, nullable: true }) email!: string | null;
  @ApiProperty() status!: string;
  @ApiProperty() version!: number;
  @ApiProperty({ type: String, nullable: true }) assignedToId!: string | null;
  @ApiProperty({ type: ReviewPersonResponse, nullable: true })
  assignedTo!: ReviewPersonResponse | null;
  @ApiProperty({ type: ReviewSourceResponse }) source!: ReviewSourceResponse;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}
export class DuplicatePageResponse {
  @ApiProperty({ type: [DuplicateLeadResponse] })
  items!: DuplicateLeadResponse[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() reviewToken!: string;
}
export class PendingInquiryResponse {
  @ApiProperty() id!: string;
  @ApiProperty() version!: number;
  @ApiProperty({ format: 'date-time' }) receivedAt!: string;
  @ApiProperty() landing!: string;
  @ApiProperty({ type: ReviewSourceResponse }) source!: ReviewSourceResponse;
  @ApiProperty() name!: string;
  @ApiProperty() phone!: string;
  @ApiProperty({ type: String, nullable: true }) email!: string | null;
}
export class PendingPageResponse {
  @ApiProperty({ type: [PendingInquiryResponse] })
  items!: PendingInquiryResponse[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
}
export class PendingDetailResponse {
  @ApiProperty({ type: PendingInquiryResponse })
  inquiry!: PendingInquiryResponse;
  @ApiProperty({ type: DuplicatePageResponse }) matches!: DuplicatePageResponse;
}
export class ReviewResolutionResponse {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['CREATED', 'MERGED', 'DISCARDED'] })
  reviewStatus!: string;
  @ApiProperty({ type: String, nullable: true }) leadId!: string | null;
  @ApiProperty() version!: number;
}
