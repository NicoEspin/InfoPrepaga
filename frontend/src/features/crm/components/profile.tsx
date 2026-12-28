'use client';
import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { LoadingButton } from '@/components/ui/loading-button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldLabel } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import {
  type Activity,
  type LeadNote,
  type Catalogs,
  type Page,
  type Seller,
  crmRequest,
  commercialProfileOptions,
  personName,
  useCrmQuery,
  useIdentity,
  useRefreshCrm
} from '../api';
import {
  EmptyState,
  Feedback,
  LoadingState,
  Pagination,
  RefreshButton,
  SelectField,
  useAction
} from './shared';

import { PipelineManagementSelect } from './pipeline-management-select';

import { stages } from '@/features/pipeline/api/types';

import { LeadForm } from './lead-form';
import { TaskForm } from './task-form';
import { ImportAppearances } from '@/features/lead-imports/components/import-appearances';
import { Attachments } from './attachments';

const format = new Intl.DateTimeFormat('es-AR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'America/Argentina/Buenos_Aires'
});
const titles: Record<string, string> = {
  registered: 'Lead creado',

  'pipeline-reactivated': 'Reactivación en pipeline',

  'commercial-stage': 'Cambio de etapa comercial',

  'portfolio-classified': 'Clasificación de cartera',

  'landing-inquiry': 'Solicitud de cotización web',
  'creation-reviewed': 'Revisión de alta confirmada',
  'landing-review': 'Consulta web revisada',
  'ycloud-inbound': 'Ingreso por WhatsApp · YCloud',
  imported: 'Importación Excel',
  imported_history: 'Historia incorporada desde Excel',
  assigned: 'Asignación',
  edited: 'Datos actualizados',
  status: 'Cambio de estado',
  note: 'Nota',
  scheduled: 'Tarea programada',
  'task-edited': 'Tarea actualizada',
  'task-completed': 'Tarea completada',
  'task-reopened': 'Tarea reabierta',
  'attachment-uploaded': 'Archivo cargado',
  'attachment-renamed': 'Archivo renombrado',
  'attachment-downloaded': 'Archivo descargado',
  'attachment-deleted': 'Archivo eliminado'
};
export function CommercialProfileModal({
  leadId,
  opening,
  onClose
}: {
  leadId: string;
  opening: string;
  onClose: () => void;
}) {
  const identity = useIdentity();
  const actor = identity.data;
  const admin = actor?.roles.includes('ADMIN') ?? false;
  const [page, setPage] = useState(1);
  const [notesPage, setNotesPage] = useState(1);
  const [note, setNote] = useState('');
  const [editor, setEditor] = useState<'lead' | 'task' | null>(null);
  const [deletion, setDeletion] = useState<{ name: string; version: number } | null>(null);
  const [deleteAttempted, setDeleteAttempted] = useState(false);
  const cancelDeletion = useRef<HTMLButtonElement>(null);
  const client = useQueryClient();
  const action = useAction();
  const refresh = useRefreshCrm();
  const profile = useQuery(commercialProfileOptions(actor?.id, leadId, opening));
  const history = useCrmQuery<Page<Activity>>(
    actor?.id,
    `leads/${leadId}/history?page=${page}&pageSize=10&excludeNotes=true`,
    profile.isSuccess
  );
  const notes = useCrmQuery<Page<LeadNote>>(
    actor?.id,
    `leads/${leadId}/notes?page=${notesPage}&pageSize=10`,
    profile.isSuccess
  );
  const catalogs = useCrmQuery<Catalogs>(actor?.id, 'catalogs');
  const sellers = useCrmQuery<Seller[]>(actor?.id, 'users', admin);
  const lead = profile.data;
  const update = (suffix: string, data: object) =>
    action.run(
      async () => {
        await crmRequest(`leads/${leadId}${suffix}`, {
          method: 'PATCH',
          body: JSON.stringify({ ...data, version: lead?.version })
        });
        await refresh();
      },
      'Cambios guardados.',
      suffix
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) onClose();
      }}
    >
      <DialogContent
        className='max-h-[90dvh] overflow-y-auto sm:max-w-5xl'
        showCloseButton={!action.pending}
        aria-busy={profile.isFetching || action.pending}
      >
        <DialogHeader>
          <DialogTitle className='pr-6 break-words'>
            {profile.isError ? 'Perfil no disponible' : (lead?.name ?? 'Perfil del lead')}
          </DialogTitle>
          <DialogDescription>Datos comerciales e historial de seguimiento.</DialogDescription>
        </DialogHeader>
        <Feedback
          error={identity.error ?? profile.error}
          onRetry={() => {
            if (identity.error) void identity.refetch();
            else void profile.refetch();
          }}
          retrying={identity.isFetching || profile.isFetching}
        />
        {profile.isPending && !identity.error && <LoadingState label='Cargando perfil…' rows={4} />}
        {!profile.isError && lead && actor && (
          <>
            <div className='bg-card grid min-w-0 gap-3 rounded-lg border p-4 md:flex md:items-start md:justify-between'>
              <div className='text-muted-foreground min-w-0 space-y-1 text-sm break-words'>
                <Badge variant='secondary' className='mb-1'>
                  {catalogs.data?.statuses.find((status) => status.id === lead.status)?.name ??
                    lead.status}
                </Badge>
                <p>
                  {lead.email || 'Sin correo'} · {lead.phone || 'Sin teléfono'}
                </p>
                <p>
                  {lead.company || 'Sin empresa'} · {lead.source.name}
                </p>
                <p>Responsable: {personName(lead.assignedTo)}</p>
                {lead.commercialStage && (
                  <p>
                    Etapa:{' '}
                    {stages[lead.commercialStage as keyof typeof stages] ?? lead.commercialStage}
                  </p>
                )}
                {catalogs.data?.pipelinePeriodsEnabled && (
                  <PipelineManagementSelect
                    lead={lead}
                    disabled={action.pending || profile.isFetching}
                  />
                )}
                <p>Ingreso: {format.format(new Date(lead.createdAt))}</p>
              </div>
              <div className='flex flex-wrap gap-2'>
                {admin && (
                  <Button
                    variant='destructive'
                    disabled={action.pending}
                    onClick={() => {
                      setDeleteAttempted(false);
                      setDeletion({ name: lead.name, version: lead.version });
                    }}
                  >
                    Eliminar lead
                  </Button>
                )}
                <Button
                  variant='outline'
                  disabled={action.pending || !catalogs.data}
                  onClick={() => setEditor('lead')}
                >
                  Editar
                </Button>
                <Button
                  disabled={action.pending || !lead.assignedToId}
                  onClick={() => setEditor('task')}
                >
                  Crear tarea
                </Button>
                <RefreshButton
                  fetching={profile.isFetching}
                  disabled={action.pending}
                  onRefresh={() => void profile.refetch()}
                />
              </div>
            </div>
            <div className='grid min-w-0 gap-4 md:grid-cols-2'>
              <Card>
                <CardHeader>
                  <CardTitle>Estado y responsable</CardTitle>
                </CardHeader>
                <CardContent className='grid gap-4'>
                  <form
                    key={`status-${lead.version}`}
                    onSubmit={(event) => {
                      event.preventDefault();
                      void update('/status', {
                        status: String(new FormData(event.currentTarget).get('status'))
                      });
                    }}
                  >
                    <SelectField
                      label='Estado'
                      name='status'
                      value={lead.status}
                      options={catalogs.data?.statuses ?? []}
                      disabled={action.pending}
                    />
                    <LoadingButton
                      className='mt-2'
                      type='submit'
                      loading={action.pending && action.active === '/status'}
                      loadingLabel='Cambiando estado…'
                      disabled={action.pending || !catalogs.data}
                    >
                      Cambiar estado
                    </LoadingButton>
                  </form>
                  {admin && (
                    <form
                      key={`assignment-${lead.version}`}
                      onSubmit={(event) => {
                        event.preventDefault();
                        void update('/assignment', {
                          assignedToId: String(
                            new FormData(event.currentTarget).get('assignedToId')
                          )
                        });
                      }}
                    >
                      <SelectField
                        label='Responsable'
                        name='assignedToId'
                        disabled={action.pending}
                        value={lead.assignedToId ?? ''}
                        options={[
                          { id: '', name: 'Seleccioná un responsable' },
                          ...(sellers.data
                            ?.filter(
                              (seller) =>
                                seller.isActive &&
                                seller.roles.some((role) =>
                                  ['ADMIN', 'VENDEDOR'].includes(role.role.name)
                                )
                            )
                            .map((seller) => ({ id: seller.id, name: personName(seller) })) ?? [])
                        ]}
                        required
                      />
                      <LoadingButton
                        className='mt-2'
                        type='submit'
                        loading={action.pending && action.active === '/assignment'}
                        loadingLabel='Reasignando lead…'
                        disabled={action.pending || !sellers.data}
                      >
                        Reasignar y transferir pendientes
                      </LoadingButton>
                    </form>
                  )}
                  <p>{lead.observations || 'Sin observaciones.'}</p>
                  <Feedback
                    error={catalogs.error ?? sellers.error}
                    onRetry={() => {
                      void catalogs.refetch();
                      if (admin) void sellers.refetch();
                    }}
                    retrying={catalogs.isFetching || sellers.isFetching}
                  />
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle>Próxima actividad</CardTitle>
                </CardHeader>
                <CardContent>
                  {lead.nextActivity ? (
                    <>
                      <p>{lead.nextActivity.title}</p>
                      <p>
                        {format.format(new Date(lead.nextActivity.dueAt))} ·{' '}
                        {lead.nextActivity.duration} minutos
                      </p>
                      <LoadingButton
                        loading={action.pending && action.active === 'activity'}
                        loadingLabel='Completando actividad…'
                        disabled={action.pending}
                        onClick={() =>
                          void action.run(
                            async () => {
                              await crmRequest(`tasks/${lead.nextActivity!.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({
                                  version: lead.nextActivity!.version,
                                  completed: true
                                })
                              });
                              await refresh();
                            },
                            'Actividad completada.',
                            'activity'
                          )
                        }
                      >
                        Marcar completada
                      </LoadingButton>
                    </>
                  ) : (
                    <p>Sin actividad pendiente.</p>
                  )}
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle>Notas</CardTitle>
                </CardHeader>
                <CardContent>
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      const form = event.currentTarget;
                      const text = String(new FormData(form).get('text'));
                      void action.run(
                        async () => {
                          await crmRequest(`leads/${leadId}/notes`, {
                            method: 'POST',
                            body: JSON.stringify({ text })
                          });
                          form.reset();
                          setNote('');
                          setNotesPage(1);
                          await Promise.all([
                            refresh(),
                            client.invalidateQueries({ queryKey: ['pipeline', actor?.id] })
                          ]);
                        },
                        'Nota guardada.',
                        'note'
                      );
                    }}
                  >
                    <Field>
                      <FieldLabel htmlFor='commercial-note'>Nueva nota</FieldLabel>
                      <Textarea
                        name='text'
                        id='commercial-note'
                        required
                        maxLength={500}
                        disabled={action.pending}
                        value={note}
                        onChange={(event) => setNote(event.target.value)}
                        aria-describedby='commercial-note-count'
                      />
                      <span id='commercial-note-count' className='text-muted-foreground text-sm'>
                        {note.length}/500 caracteres
                      </span>
                    </Field>
                    <LoadingButton
                      className='mt-2'
                      type='submit'
                      loading={action.pending && action.active === 'note'}
                      loadingLabel='Guardando nota…'
                      disabled={action.pending || !note.trim()}
                    >
                      Guardar nota
                    </LoadingButton>
                  </form>
                  <div className='mt-4 grid gap-3'>
                    <Feedback
                      error={notes.error}
                      onRetry={() => void notes.refetch()}
                      retrying={notes.isFetching}
                    />
                    {notes.isPending ? (
                      <LoadingState label='Cargando notas…' rows={2} />
                    ) : !notes.isError ? (
                      <>
                        <p className='text-muted-foreground text-sm'>Más recientes primero.</p>
                        {!notes.data?.items.length && (
                          <EmptyState
                            title='Sin notas todavía'
                            description='Las notas de este lead aparecerán aquí.'
                          />
                        )}
                        <ol className='grid gap-3'>
                          {notes.data?.items.map((entry) => (
                            <li
                              key={entry.id}
                              className='grid gap-1 border-b pb-3 text-sm break-words last:border-b-0'
                            >
                              <p className='text-muted-foreground'>
                                {format.format(new Date(entry.createdAt))} ·{' '}
                                {personName(entry.author)}
                              </p>
                              <p className='whitespace-pre-wrap'>{entry.text}</p>
                            </li>
                          ))}
                        </ol>
                        {notes.data && (
                          <Pagination
                            page={notesPage}
                            total={notes.data.total}
                            pageSize={10}
                            onPage={setNotesPage}
                            busy={notes.isFetching}
                          />
                        )}
                      </>
                    ) : null}
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle>Historial</CardTitle>
                </CardHeader>
                <CardContent>
                  <Feedback
                    error={history.error}
                    onRetry={() => void history.refetch()}
                    retrying={history.isFetching}
                  />
                  {history.isPending ? (
                    <LoadingState label='Cargando historial…' rows={2} />
                  ) : (
                    !history.isError && (
                      <>
                        {!history.data?.items.length && (
                          <EmptyState
                            title='Sin actividades todavía'
                            description='Los cambios y seguimientos de este lead aparecerán aquí.'
                          />
                        )}
                        <ol className='grid gap-3'>
                          {history.data?.items.map((item) => (
                            <li
                              key={item.id}
                              className='space-y-1 border-b pb-3 text-sm break-words last:border-b-0'
                            >
                              <strong>{titles[item.kind] ?? item.kind}</strong>
                              <p>
                                {format.format(new Date(item.createdAt))} ·{' '}
                                {personName(item.actor) === 'Sin asignar'
                                  ? 'Sistema'
                                  : personName(item.actor)}
                              </p>
                              {item.kind === 'landing-inquiry' && (
                                <div>
                                  <p>
                                    {String(item.detail.contactName ?? '')} ·{' '}
                                    {String(item.detail.contactPhone ?? '')} ·{' '}
                                    {String(item.detail.contactEmail ?? '')}
                                  </p>
                                  <p>
                                    {item.detail.source === 'LANDING_IP'
                                      ? 'InfoPrepaga'
                                      : 'Coberturas Médicas'}
                                    {' · Formulario '}
                                    {String(item.detail.formId ?? '')}
                                  </p>
                                  <p>
                                    Autorización registrada · Aviso{' '}
                                    {String(item.detail.privacyVersion ?? '')}
                                  </p>
                                  <p>
                                    Situación laboral: {String(item.detail.employment ?? '')}
                                    {item.detail.age != null &&
                                      ` · Edad: ${String(item.detail.age)}`}
                                    {item.detail.group != null &&
                                      ` · Grupo: ${String(item.detail.group)}`}
                                    {item.detail.plan != null &&
                                      ` · Plan: ${String(item.detail.plan)}`}
                                    {item.detail.budget != null &&
                                      ` · Presupuesto: ${String(item.detail.budget)}`}
                                  </p>
                                  {item.detail.needsReview === true && (
                                    <p>
                                      Revisión administrativa pendiente: coincidencias de contacto
                                      ambiguas. No se fusionaron fichas.
                                    </p>
                                  )}
                                </div>
                              )}
                              {item.kind === 'ycloud-inbound' && (
                                <div>
                                  <p>
                                    {item.detail.isTestMessage === true
                                      ? 'Prueba YCloud · mensaje sin anuncio'
                                      : item.detail.linked
                                        ? 'Nuevo ingreso vinculado al contacto existente.'
                                        : 'Contacto creado desde un anuncio de Meta.'}
                                  </p>
                                  {typeof item.detail.adId === 'string' && (
                                    <p>Anuncio: {item.detail.adId}</p>
                                  )}
                                  {typeof item.detail.messageAt === 'string' && (
                                    <p>
                                      Mensaje recibido:{' '}
                                      {format.format(new Date(item.detail.messageAt))}
                                    </p>
                                  )}
                                  <p>Atención manual en WhatsApp o YCloud.</p>
                                </div>
                              )}
                              {['imported', 'imported_history'].includes(item.kind) && (
                                <div>
                                  <p>
                                    {String(item.detail.sheet ?? '')} · Fila{' '}
                                    {String(item.detail.rowNumber ?? '')}
                                  </p>
                                  <p>{String(item.detail.observations ?? '')}</p>
                                </div>
                              )}
                              {item.kind === 'status' && (
                                <p>
                                  {
                                    catalogs.data?.statuses.find(
                                      (status) => status.id === item.detail.from
                                    )?.name
                                  }{' '}
                                  →{' '}
                                  {
                                    catalogs.data?.statuses.find(
                                      (status) => status.id === item.detail.to
                                    )?.name
                                  }
                                </p>
                              )}
                              {item.kind === 'assigned' && (
                                <div>
                                  <p>Nuevo responsable: {item.assignedToName ?? 'No disponible'}</p>
                                  <p>
                                    {item.detail.automatic
                                      ? 'Reparto automático'
                                      : 'Reasignación administrativa'}
                                  </p>
                                </div>
                              )}
                            </li>
                          ))}
                        </ol>
                        {history.data && (
                          <Pagination
                            page={page}
                            total={history.data.total}
                            pageSize={10}
                            onPage={setPage}
                            busy={history.isFetching}
                          />
                        )}
                      </>
                    )
                  )}
                </CardContent>
              </Card>
            </div>
            <Feedback error={action.error} message={action.message} pending={action.pending} />
            <ImportAppearances key={leadId} actorId={actor.id} leadId={leadId} />
            <Attachments leadId={leadId} actorId={actor.id} />
            <AlertDialog
              open={Boolean(deletion)}
              onOpenChange={(open) => {
                if (!open && !action.pending) setDeletion(null);
              }}
            >
              <AlertDialogContent initialFocus={cancelDeletion} aria-busy={action.pending}>
                <AlertDialogHeader>
                  <AlertDialogTitle>¿Eliminar este lead definitivamente?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Se eliminará {deletion?.name} de Leads y del pipeline, junto con sus tareas,
                    notas, historial y archivos adjuntos. Esta acción no se puede deshacer.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <Feedback error={deleteAttempted ? action.error : null} />
                <AlertDialogFooter>
                  <AlertDialogCancel ref={cancelDeletion} disabled={action.pending}>
                    Cancelar
                  </AlertDialogCancel>
                  <LoadingButton
                    variant='destructive'
                    loading={action.pending && action.active === 'delete'}
                    loadingLabel='Eliminando lead…'
                    disabled={action.pending || !deletion}
                    onClick={() => {
                      if (!deletion) return;
                      setDeleteAttempted(true);
                      void action.run(
                        async () => {
                          await crmRequest(`leads/${leadId}`, {
                            method: 'DELETE',
                            body: JSON.stringify({ version: deletion.version })
                          });
                          await client.cancelQueries({
                            queryKey: ['crm', actor.id, 'profile', leadId]
                          });
                          onClose();
                          await Promise.all([
                            refresh(),
                            client.invalidateQueries({ queryKey: ['pipeline', actor.id] })
                          ]);
                        },
                        'Lead eliminado definitivamente.',
                        'delete'
                      );
                    }}
                  >
                    Eliminar definitivamente
                  </LoadingButton>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            {editor === 'lead' && catalogs.data && (
              <LeadForm
                lead={lead}
                catalogs={catalogs.data}
                admin={admin}
                onClose={() => setEditor(null)}
              />
            )}
            {editor === 'task' && (
              <TaskForm actor={actor} lead={lead} onClose={() => setEditor(null)} />
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
