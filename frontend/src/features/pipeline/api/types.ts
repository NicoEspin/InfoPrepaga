// Keep the persisted API codes: only their business names change.
export const stages = {
  NEW: 'Nuevo',
  CONTACTED: 'Contactado',
  FOLLOW_UP: 'Cotizado',
  PROPOSAL: 'Venta',
  CLOSED: 'No califica',
  NOT_INTERESTED: 'No interesa',
  UNKNOWN: 'Sin historial verificable'
};
export type Stage = keyof typeof stages;
export type PipelineLead = {
  id: string;
  name: string;
  company: string | null;
  phone: string | null;
  status: string;
  latestNote: { id: string; text: string } | null;
  stageEnteredAt: string;
  version: number;
  commercialStage: Stage;
  readOnly?: boolean;
  source: { id: string; name: string };
  assignedTo: { id: string; firstName: string | null; lastName: string | null } | null;
};
export type PipelinePage = {
  readOnly?: boolean;
  periodsEnabled?: boolean;
  items: PipelineLead[];
  total: number;
  page: number;
  pageSize: number;
};
