import { queryOptions } from '@tanstack/react-query';
import { getPendingReview, listPendingReviews } from './service';

export const pendingReviewsOptions = (actorId: string, page: number) =>
  queryOptions({
    queryKey: ['crm', actorId, 'duplicate-reviews', page],
    queryFn: ({ signal }) => listPendingReviews(page, signal),
    refetchInterval: 30_000,
    retry: false,
    gcTime: 0
  });
export const pendingReviewOptions = (actorId: string, id: string, page: number) =>
  queryOptions({
    queryKey: ['crm', actorId, 'duplicate-review', id, page],
    queryFn: ({ signal }) => getPendingReview(id, page, signal),
    retry: false,
    gcTime: 0
  });
