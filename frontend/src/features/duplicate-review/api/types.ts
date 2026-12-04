import type { Page, Person } from '@/features/crm/api';

export type DuplicateLead = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  source: { name: string };
  status: string;
  createdAt: string;
  assignedToId: string | null;
  assignedTo: Person | null;
  version: number;
};
export type DuplicatePage = Page<DuplicateLead> & { reviewToken: string };
export type PendingInquiry = {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  source: { name: string };
  landing: string;
  receivedAt: string;
  version: number;
};
export type PendingDetail = { inquiry: PendingInquiry; matches: DuplicatePage };
export type ReviewAction = 'CREATE' | 'MERGE' | 'DISCARD';
export type ReviewResolution = {
  id: string;
  reviewStatus: 'CREATED' | 'MERGED' | 'DISCARDED';
  leadId: string | null;
  version: number;
};
