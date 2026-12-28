'use client';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardCode,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type KeyboardCoordinateGetter
} from '@dnd-kit/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CrmContent } from '@/components/layout/crm-content';
import { CrmPageHeader } from '@/components/layout/crm-page-header';
import { Icons } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { LeadPhoneCell } from '@/features/leads/components/lead-phone-cell';
import { PipelineNoteDialog } from './pipeline-note-dialog';
import { PipelineBoardScroll } from './pipeline-board-scroll';
import { Input } from '@/components/ui/input';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import {
  Card,
  CardAction,
  CardHeader,
  CardTitle,
  CardContent,
  CardDescription
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog';
import { useLeadProfile } from '@/features/lead-profile/components/lead-profile-provider';
import { useDebounce } from '@/hooks/use-debounce';
import { cn } from '@/lib/utils';
import {
  type Catalogs,
  type Identity,
  type Seller,
  personName,
  useCrmQuery
} from '@/features/crm/api';
import { Feedback, LoadingState, Pagination, EmptyState } from '@/features/crm/components/shared';
import { pipelineQuery } from '../api/queries';
import { moveStage } from '../api/service';
import { stages, type PipelineLead, type Stage } from '../api/types';
import './pipeline.css';

const monthFormat = new Intl.DateTimeFormat('es-AR', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC'
});

const stageEntries = Object.entries(stages) as [Stage, string][];
const millisecondsPerDay = 24 * 60 * 60 * 1000;

const moveWithArrows: KeyboardCoordinateGetter = (event, { context, currentCoordinates }) => {
  if (event.code !== KeyboardCode.Left && event.code !== KeyboardCode.Right) return;
  event.preventDefault();
  const stageIndex = stageEntries.findIndex(([stage]) => stage === context.over?.id);
  if (stageIndex === -1 || !context.collisionRect) return;
  const nextStage = stageEntries[stageIndex + (event.code === KeyboardCode.Right ? 1 : -1)];
  if (!nextStage) return;
  const target = context.droppableRects.get(nextStage[0]);
  if (!target) return;
  return {
    x: target.left + (target.width - context.collisionRect.width) / 2,
    y: currentCoordinates.y
  };
};

function PipelineColumn({ stage, children }: { stage: Stage; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage, disabled: stage === 'UNKNOWN' });

  return (
    <section
      ref={setNodeRef}
      className='pipeline-column'
      data-stage={stage === 'FOLLOW_UP' ? 'following' : stage.toLowerCase()}
      data-drop-target={isOver || undefined}
      aria-label={stages[stage]}
    >
      {children}
    </section>
  );
}

function PipelineLeadCard({
  lead,
  disabled,
  statusLabel,
  actorId,
  now,
  onOpen,
  onMove,
  periodsEnabled = false
}: {
  lead: PipelineLead;
  periodsEnabled?: boolean;
  disabled: boolean;
  statusLabel: string;
  actorId: string;
  now: number;
  onOpen: (id: string) => void;
  onMove: (lead: PipelineLead, target: Stage) => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useDraggable({
    id: lead.id,
    disabled
  });
  const daysInStage = Math.max(
    0,
    Math.floor((now - Date.parse(lead.stageEnteredAt)) / millisecondsPerDay)
  );

  return (
    <Card
      ref={setNodeRef}
      className='pipeline-card pipeline-lead-card'
      data-dragging={isDragging || undefined}
    >
      <CardHeader>
        <div className='pipeline-lead-identity'>
          <Avatar aria-hidden='true'>
            <AvatarFallback>
              {lead.name
                .trim()
                .split(/\s+/)
                .filter(Boolean)
                .filter((_, index, parts) => index === 0 || index === parts.length - 1)
                .map((part) => Array.from(part)[0])
                .join('')
                .toLocaleUpperCase('es-AR') || '?'}
            </AvatarFallback>
          </Avatar>
          <div className='min-w-0'>
            <CardTitle>
              <button
                type='button'
                className='text-primary focus-visible:outline-ring rounded-sm text-left break-words underline-offset-2 hover:underline'
                onClick={() => onOpen(lead.id)}
              >
                {lead.name}
              </button>
            </CardTitle>
            {lead.company && (
              <CardDescription className='truncate' title={lead.company}>
                {lead.company}
              </CardDescription>
            )}
          </div>
        </div>
        <CardAction>
          <Button
            {...attributes}
            {...listeners}
            ref={setActivatorNodeRef}
            type='button'
            variant='ghost'
            size='icon-sm'
            className='pipeline-drag-handle'
            aria-label={`Arrastrar ${lead.name}`}
            disabled={disabled}
          >
            <Icons.gripVertical aria-hidden='true' />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className='flex flex-col gap-2'>
        <LeadPhoneCell phone={lead.phone} compact />
        <div className='pipeline-lead-meta'>
          <Badge
            variant='secondary'
            className='max-w-full whitespace-normal'
            title='Estado de contacto'
          >
            {statusLabel}
          </Badge>
          <span
            className='text-muted-foreground truncate text-xs'
            title={`Origen: ${lead.source.name}`}
          >
            {lead.source.name}
          </span>
        </div>
        <p className='pipeline-lead-owner' title='Responsable'>
          <Icons.user aria-hidden='true' />
          <span>
            {lead.assignedTo
              ? [lead.assignedTo.firstName, lead.assignedTo.lastName].filter(Boolean).join(' ') ||
                'Responsable asignado'
              : 'Sin asignar'}
          </span>
        </p>
        <div className='bg-muted flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5'>
          {lead.latestNote ? (
            <button
              type='button'
              className='focus-visible:outline-ring min-w-0 flex-1 rounded-sm text-left text-xs hover:underline'
              aria-label={`Ver notas de ${lead.name}. Última nota: ${lead.latestNote.text}`}
              title={lead.latestNote.text}
              onClick={() => onOpen(lead.id)}
            >
              <span className='line-clamp-2 wrap-anywhere'>{lead.latestNote.text}</span>
            </button>
          ) : (
            <span className='text-muted-foreground flex-1 text-xs'>Sin notas</span>
          )}
          <PipelineNoteDialog actorId={actorId} lead={lead} />
        </div>
        {lead.commercialStage !== 'PROPOSAL' &&
          lead.commercialStage !== 'CLOSED' &&
          lead.commercialStage !== 'NOT_INTERESTED' &&
          lead.commercialStage !== 'UNKNOWN' &&
          Number.isFinite(daysInStage) && (
            <p
              className={cn(
                'flex items-center gap-1.5 text-xs',
                daysInStage > 3 ? 'text-destructive font-semibold' : 'text-muted-foreground'
              )}
            >
              <Icons.clock className='size-3.5' aria-hidden='true' />
              {daysInStage} {daysInStage === 1 ? 'día' : 'días'} en esta etapa
            </p>
          )}
        <NativeSelect
          className='w-full'
          aria-label={`Etapa de ${lead.name}`}
          value={lead.commercialStage}
          disabled={disabled}
          onChange={(e) => onMove(lead, e.target.value as Stage)}
        >
          {lead.commercialStage === 'UNKNOWN' && (
            <NativeSelectOption value='UNKNOWN'>Sin historial verificable</NativeSelectOption>
          )}
          {stageEntries
            .filter(
              ([key]) =>
                key !== 'UNKNOWN' &&
                (key !== 'NOT_INTERESTED' ||
                  periodsEnabled ||
                  lead.commercialStage === 'NOT_INTERESTED')
            )
            .map(([stage, label]) => (
              <NativeSelectOption key={stage} value={stage}>
                {label}
              </NativeSelectOption>
            ))}
        </NativeSelect>
      </CardContent>
    </Card>
  );
}

export function CommercialPipeline({
  actor,
  currentMonth
}: {
  actor: Identity;
  currentMonth: string;
}) {
  const admin = actor.roles.includes('ADMIN');
  const client = useQueryClient();
  const { openLead } = useLeadProfile();
  const [search, setSearch] = useState('');
  const q = useDebounce(search, 300);
  const [source, setSource] = useState('');
  const [owner, setOwner] = useState('');
  const [stage, setStage] = useState('');
  const [month, setMonth] = useState(currentMonth);
  const [monthDraft, setMonthDraft] = useState(currentMonth);
  const [monthInvalid, setMonthInvalid] = useState(false);
  const monthInput = useRef<HTMLInputElement>(null);
  const [page, setPage] = useState(1);
  const query = new URLSearchParams({
    q,
    sourceId: source,
    assignedToId: owner,
    stage,
    month,
    page: String(page),
    pageSize: '50'
  });
  for (const key of ['q', 'sourceId', 'assignedToId', 'stage']) {
    if (!query.get(key)) query.delete(key);
  }
  const leads = useQuery(pipelineQuery(actor.id, query.toString()));
  const catalogs = useCrmQuery<Catalogs>(actor.id, 'catalogs');
  const users = useCrmQuery<Seller[]>(actor.id, 'users', admin);
  const [error, setError] = useState<Error | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [correction, setCorrection] = useState<{ lead: PipelineLead; stage: Stage } | null>(null);
  const [reason, setReason] = useState('');
  const [draggedLead, setDraggedLead] = useState<PipelineLead | null>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const boardViewport = useRef<HTMLDivElement>(null);
  const dndId = useId();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: moveWithArrows, scrollBehavior: 'instant' })
  );

  const detectStage: CollisionDetection = (args) => {
    const pointer = args.pointerCoordinates;
    if (!pointer) return rectIntersection(args);
    const viewport = boardViewport.current?.getBoundingClientRect();
    if (
      !viewport ||
      pointer.x < viewport.left ||
      pointer.x > viewport.right ||
      pointer.y < viewport.top ||
      pointer.y > viewport.bottom
    ) {
      return [];
    }
    return pointerWithin(args);
  };

  function changeMonth(value: string) {
    setMonthDraft(value);
    setMonthInvalid(false);
    setError(null);
    setMessage('');
    if (!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value) || value > currentMonth) return;
    setMonth(value);
    setPage(1);
  }

  async function move(lead: PipelineLead, target: Stage, correctionReason?: string) {
    if (
      lead.commercialStage === target ||
      lock.current ||
      target === 'UNKNOWN' ||
      leads.data?.readOnly
    )
      return;

    if (lead.commercialStage === 'PROPOSAL' && !correctionReason) {
      if (admin) {
        setCorrection({ lead, stage: target });
        setReason('');
      }
      return;
    }
    lock.current = true;
    setBusy(true);
    setError(null);
    setMessage('');
    try {
      await moveStage(lead.id, lead.version, target, correctionReason, month);

      setCorrection(null);
      setMessage(`${lead.name}: ${stages[target]}. Movimiento guardado.`);
      await Promise.all([
        client.invalidateQueries({ queryKey: ['pipeline', actor.id] }),
        client.invalidateQueries({ queryKey: ['crm', actor.id] })
      ]);
    } catch (e) {
      setError(e instanceof Error ? e : new Error('No se pudo mover el lead'));
      await leads.refetch();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <CrmContent>
      <div className='pipeline-content flex flex-col gap-4'>
        <CrmPageHeader
          title='Pipeline comercial'

          description={
            leads.data?.readOnly
              ? 'Pipeline histórico: conserva la etapa al cierre del mes. Reactivá desde Leads para continuar en el pipeline actual.'
              : 'Un recorrido por lead. Entrar en Venta registra una venta ganada. Las etapas de descarte conservan el lead y permiten recuperarlo.'
          }
        />
        <fieldset className='bg-card grid min-w-0 gap-3 rounded-lg border p-3 sm:grid-cols-2 sm:p-4 lg:grid-cols-3 xl:grid-cols-5'>
          <legend className='sr-only'>Filtros del pipeline</legend>
          <Field>
            <div className='flex items-center justify-between gap-2'>
              <FieldLabel htmlFor='pipeline-month'>Mes</FieldLabel>
              {monthDraft !== currentMonth && (
                <Button
                  type='button'
                  variant='link'
                  className='h-auto p-0 leading-snug'
                  onClick={() => {
                    changeMonth(currentMonth);
                    monthInput.current?.focus();
                  }}
                >
                  Mes actual
                </Button>
              )}
            </div>
            <Input
              ref={monthInput}
              id='pipeline-month'
              type='month'
              min='0001-01'
              max={currentMonth}
              placeholder='AAAA-MM'
              value={monthDraft}
              aria-invalid={monthInvalid || undefined}
              aria-describedby={monthInvalid ? 'pipeline-month-error' : undefined}
              onChange={(e) => changeMonth(e.target.value)}
              onBlur={() => setMonthInvalid(monthDraft !== month)}
            />
            {monthInvalid && (
              <FieldError id='pipeline-month-error'>
                Ingresá un mes válido (AAAA-MM), hasta el mes actual.
              </FieldError>
            )}
          </Field>
          <Field>
            <FieldLabel htmlFor='pipeline-search'>Buscar lead</FieldLabel>
            <Input
              id='pipeline-search'
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor='pipeline-source'>Origen</FieldLabel>
            <NativeSelect
              className='w-full'
              id='pipeline-source'
              value={source}
              onChange={(e) => {
                setSource(e.target.value);
                setPage(1);
              }}
            >
              <NativeSelectOption value=''>Todos</NativeSelectOption>
              {catalogs.data?.sources.map((s) => (
                <NativeSelectOption key={s.id} value={s.id}>
                  {s.name}
                  {s.isActive ? '' : ' (inactivo)'}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          {admin && (
            <Field>
              <FieldLabel htmlFor='pipeline-owner'>Responsable</FieldLabel>
              <NativeSelect
                className='w-full'
                id='pipeline-owner'
                value={owner}
                onChange={(e) => {
                  setOwner(e.target.value);
                  setPage(1);
                }}
              >
                <NativeSelectOption value=''>Todos</NativeSelectOption>
                {users.data?.map((u) => (
                  <NativeSelectOption key={u.id} value={u.id}>
                    {personName(u)}
                    {u.isActive ? '' : ' (inactivo)'}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor='pipeline-stage'>Etapa</FieldLabel>
            <NativeSelect
              className='w-full'
              id='pipeline-stage'
              value={stage}
              onChange={(e) => {
                setStage(e.target.value);
                setPage(1);
              }}
            >
              <NativeSelectOption value=''>Todas</NativeSelectOption>
              {stageEntries
                .filter(
                  ([key]) =>
                    key !== 'UNKNOWN' &&
                    (key !== 'NOT_INTERESTED' ||
                      catalogs.data?.pipelinePeriodsEnabled ||
                      leads.data?.items.some((item) => item.commercialStage === 'NOT_INTERESTED'))
                )
                .map(([k, v]) => (
                  <NativeSelectOption key={k} value={k}>
                    {v}
                  </NativeSelectOption>
                ))}
            </NativeSelect>
          </Field>
        </fieldset>
        <Feedback
          error={leads.error ?? catalogs.error ?? (admin ? users.error : null)}
          onRetry={() => {
            void leads.refetch();
            void catalogs.refetch();
            if (admin) void users.refetch();
          }}
          retrying={leads.isFetching || catalogs.isFetching || (admin && users.isFetching)}
        />
        <Feedback error={error} message={message} pending={busy} />
        <p className='pipeline-instructions'>
          {leads.data?.readOnly ? (
            'Este pipeline es de solo lectura. Para continuar la gestión, reactivá el lead desde la tabla o su perfil.'
          ) : (
            <>
              Arrastrá desde el agarre de la tarjeta o usá el selector para cambiar de etapa. Los
              estados de contacto son independientes de estas etapas. Solo ADMIN puede corregir una
              venta. Podés recuperar tus leads de No califica o No interesa moviéndolos a otra
              etapa. El responsable de la venta es quien tenía asignado el lead.
            </>
          )}
        </p>
        {leads.isPending ? (
          <LoadingState />
        ) : (
          leads.data && (
            <>
              <p role='status'>
                {monthFormat.format(new Date(`${month}-01T00:00:00Z`))} · {leads.data.total} leads ·
                Se muestran hasta 50 por página.
              </p>
              {!leads.data.total ? (
                <EmptyState title='Sin leads' description='No hay leads para estos filtros.' />
              ) : (
                <DndContext
                  id={dndId}
                  sensors={sensors}
                  collisionDetection={detectStage}
                  onDragStart={({ active }) => {
                    setDraggedLead(leads.data.items.find((lead) => lead.id === active.id) ?? null);
                  }}
                  onDragCancel={() => setDraggedLead(null)}
                  onDragEnd={({ active, over }) => {
                    setDraggedLead(null);
                    const destination = stageEntries.find(([key]) => key === over?.id);
                    if (draggedLead?.id === active.id && destination) {
                      void move(draggedLead, destination[0]);
                    }
                  }}
                  accessibility={{
                    screenReaderInstructions: {
                      draggable:
                        'Presioná Espacio para tomar la tarjeta. Usá las flechas izquierda y derecha para elegir una etapa, Espacio para soltar y Escape para cancelar.'
                    },
                    announcements: {
                      onDragStart({ active }) {
                        const lead = leads.data.items.find((item) => item.id === active.id);
                        if (lead) return `${lead.name}, en ${stages[lead.commercialStage]}.`;
                      },
                      onDragOver({ over }) {
                        const destination = stageEntries.find(([key]) => key === over?.id);
                        return destination ? `Etapa ${destination[1]}.` : 'Fuera del tablero.';
                      },
                      onDragEnd: ({ over }) => (over ? undefined : 'Movimiento cancelado.'),
                      onDragCancel: () => 'Movimiento cancelado.'
                    }
                  }}
                >
                  <PipelineBoardScroll viewportRef={boardViewport}>
                    <div className='pipeline-board'>
                      {stageEntries
                        .filter(
                          ([key]) =>
                            (key !== 'NOT_INTERESTED' ||
                              catalogs.data?.pipelinePeriodsEnabled ||
                              leads.data?.items.some(
                                (item) => item.commercialStage === 'NOT_INTERESTED'
                              )) &&
                            (key !== 'UNKNOWN' ||
                              leads.data.items.some((l) => l.commercialStage === 'UNKNOWN'))
                        )
                        .map(([key, label]) => {
                          const items = leads.data.items.filter((l) => l.commercialStage === key);
                          return (
                            <PipelineColumn key={key} stage={key}>
                              <div className='pipeline-column-heading'>
                                <div>
                                  <h2>
                                    <span />
                                    {label}
                                  </h2>
                                  <span className='pipeline-count'>{items.length}</span>
                                </div>
                                <p>En esta página</p>
                              </div>
                              <div className='pipeline-column-cards'>
                                {items.map((l) => (
                                  <PipelineLeadCard
                                    key={l.id}
                                    lead={l}
                                    statusLabel={
                                      catalogs.data?.statuses.find(
                                        (status) => status.id === l.status
                                      )?.name ?? 'Estado no disponible'
                                    }
                                    actorId={actor.id}
                                    now={Math.max(now, leads.dataUpdatedAt)}
                                    periodsEnabled={catalogs.data?.pipelinePeriodsEnabled}
                                    disabled={
                                      busy ||
                                      Boolean(leads.data.readOnly) ||
                                      l.commercialStage === 'UNKNOWN' ||
                                      (l.commercialStage === 'PROPOSAL' && !admin)
                                    }
                                    onOpen={openLead}
                                    onMove={(lead, target) => void move(lead, target)}
                                  />
                                ))}
                                {!items.length && (
                                  <p className='pipeline-column-empty'>Sin leads en esta página.</p>
                                )}
                              </div>
                            </PipelineColumn>
                          );
                        })}
                    </div>
                  </PipelineBoardScroll>
                  <DragOverlay dropAnimation={null}>
                    {draggedLead && (
                      <div className='pipeline-drag-preview' aria-hidden='true'>
                        <strong>{draggedLead.name}</strong>
                        {draggedLead.company && <span>{draggedLead.company}</span>}
                      </div>
                    )}
                  </DragOverlay>
                </DndContext>
              )}
              <Pagination
                page={page}
                total={leads.data.total}
                pageSize={50}
                busy={busy || leads.isFetching}
                onPage={setPage}
              />
            </>
          )
        )}
        <Dialog
          open={!!correction}
          onOpenChange={(open) => {
            if (!open && !busy) setCorrection(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Corregir venta</DialogTitle>
              <DialogDescription>
                Reabrir elimina la venta vigente desde este movimiento. El cierre previo se conserva
                para cortes históricos.
              </DialogDescription>
            </DialogHeader>
            <Field>
              <FieldLabel htmlFor='correction-reason'>Motivo de la corrección</FieldLabel>
              <Input
                id='correction-reason'
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
            <DialogFooter>
              <Button variant='outline' disabled={busy} onClick={() => setCorrection(null)}>
                Cancelar
              </Button>
              <Button
                disabled={busy || !reason.trim()}
                onClick={() => correction && void move(correction.lead, correction.stage, reason)}
              >
                Guardar corrección
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </CrmContent>
  );
}
