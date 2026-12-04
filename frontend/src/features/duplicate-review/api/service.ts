import { crmRequest, type Page } from '@/features/crm/api';
import type {
  DuplicatePage,
  PendingDetail,
  PendingInquiry,
  ReviewAction,
  ReviewResolution
} from './types';

export const checkPhoneDuplicates = (phone: string, page = 1) =>
  crmRequest<DuplicatePage>('phone-duplicates', {
    method: 'POST',
    body: JSON.stringify({ phone, page, pageSize: 10 })
  });
export const listPendingReviews = (page: number, signal: AbortSignal) =>
  crmRequest<Page<PendingInquiry>>(`duplicate-reviews?page=${page}&pageSize=10`, { signal });
export const getPendingReview = (id: string, page: number, signal: AbortSignal) =>
  crmRequest<PendingDetail>(
    `duplicate-reviews/${encodeURIComponent(id)}?page=${page}&pageSize=10`,
    { signal }
  );
export const resolvePendingReview = (
  id: string,
  values: {
    version: number;
    reviewToken: string;
    action: ReviewAction;
    leadId?: string;
  }
) =>
  crmRequest<ReviewResolution>(`duplicate-reviews/${encodeURIComponent(id)}/resolve`, {
    method: 'POST',
    body: JSON.stringify(values)
  });
