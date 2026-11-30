'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { LoadingButton } from '@/components/ui/loading-button';
import { Badge } from '@/components/ui/badge';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription
} from '@/components/ui/dialog';
import { Field, FieldLabel } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import { useLeadProfile } from '@/features/lead-profile/components/lead-profile-provider';
import {
  type Identity,
  type LeadNote,
  type Page,
  type Task,
  crmRequest,
  personName,
  useCrmQuery,
  useRefreshCrm
} from '../api';
import { EmptyState, Feedback, LoadingState, Pagination, RefreshButton, useAction } from './shared';
import { TaskForm } from './task-form';

const format = new Intl.DateTimeFormat('es-AR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'America/Argentina/Buenos_Aires'
});
const priorityLabels = { HIGH: 'Alta', MEDIUM: 'Media', LOW: 'Baja' } as const;

function TaskNotesPanel({
  actorId,
  path,
  title,
  action
}: {
  actorId: string;
  path: string;
  title: string;
  action: ReturnType<typeof useAction>;
}) {
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState('');
  const refresh = useRefreshCrm();
  const notes = useCrmQuery<Page<LeadNote>>(actorId, `${path}?page=${page}&pageSize=10`);
  const inputId = `note-${path.replaceAll('/', '-')}`;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className='grid gap-4'>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const text = draft.trim();
            if (!text) return;
            void action.run(
              async () => {
                await crmRequest(path, { method: 'POST', body: JSON.stringify({ text }) });
                setDraft('');
                setPage(1);
                await refresh();
              },
              'Nota guardada.',
              path
            );
          }}
        >
          <Field>
            <FieldLabel htmlFor={inputId}>Nueva nota · {title.toLowerCase()}</FieldLabel>
            <Textarea
              id={inputId}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              required
              maxLength={500}
              disabled={action.pending}
              aria-describedby={`${inputId}-count`}
            />
            <span id={`${inputId}-count`} className='text-muted-foreground text-sm'>
              {draft.length}/500 caracteres
            </span>
          </Field>
          <LoadingButton
            type='submit'
            className='mt-2'
            loading={action.pending && action.active === path}
            loadingLabel='Guardando nota…'
            disabled={action.pending || !draft.trim()}
          >
            Guardar nota {title === 'Notas de la tarea' ? 'en la tarea' : 'en el lead'}
          </LoadingButton>
        </form>
        <Feedback
          error={notes.error}
          onRetry={() => void notes.refetch()}
          retrying={notes.isFetching}
        />
        {notes.isPending ? (
          <LoadingState label={`Cargando ${title.toLowerCase()}…`} rows={2} />
        ) : !notes.isError ? (
          <>
            <p className='text-muted-foreground text-sm'>Más recientes primero.</p>
            {!notes.data?.items.length && (
              <EmptyState
                title='Sin notas todavía'
                description='Las notas guardadas aparecerán aquí con su autor y fecha.'
              />
            )}
            <ol className='grid gap-3' aria-label={title}>
              {notes.data?.items.map((entry) => (
                <li
                  key={entry.id}
                  className='grid gap-1 border-b pb-3 text-sm break-words last:border-b-0'
                >
                  <p className='text-muted-foreground'>
                    {format.format(new Date(entry.createdAt))} · {personName(entry.author)}
                  </p>
                  <p className='whitespace-pre-wrap'>{entry.text}</p>
                </li>
              ))}
            </ol>
            {notes.data && (
              <Pagination
                page={page}
                total={notes.data.total}
                pageSize={10}
                onPage={setPage}
                busy={notes.isFetching}
              />
            )}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function TaskDetails({
  actor,
  taskId,
  onClose
}: {
  actor: Identity;
  taskId: string;
  onClose: () => void;
}) {
  const query = useCrmQuery<Task>(actor.id, `tasks/${taskId}`);
  const task = query.isError ? undefined : query.data;
  const action = useAction();
  const refresh = useRefreshCrm();
  const { openLead } = useLeadProfile();
  const [editing, setEditing] = useState(false);
  if (editing && task)
    return <TaskForm actor={actor} task={task} onClose={() => setEditing(false)} />;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) onClose();
      }}
    >
      <DialogContent
        className='max-h-[90dvh] overflow-y-auto sm:max-w-3xl'
        showCloseButton={!action.pending}
        aria-busy={query.isFetching || action.pending}
      >
        <DialogHeader>
          <DialogTitle className='pr-6 break-words'>
            {task?.title ?? 'Detalle de la tarea'}
          </DialogTitle>
          <DialogDescription>
            Consultá la actividad y registrá notas para la tarea o su lead vinculado.
          </DialogDescription>
        </DialogHeader>
        <Feedback
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
        {query.isPending && <LoadingState label='Cargando tarea…' rows={3} />}
        {task && (
          <>
            <div className='grid gap-3 rounded-lg border p-4'>
              <div className='flex flex-wrap gap-2'>
                <Badge variant='secondary'>{task.completedAt ? 'Completada' : 'Pendiente'}</Badge>
                <Badge variant='outline'>
                  Prioridad {priorityLabels[task.priority].toLowerCase()}
                </Badge>
              </div>
              <dl className='grid gap-2 text-sm break-words'>
                <div>
                  <dt className='text-muted-foreground'>Contacto</dt>
                  <dd>{task.lead?.name ?? task.contact}</dd>
                </div>
                <div>
                  <dt className='text-muted-foreground'>Fecha y hora · Buenos Aires</dt>
                  <dd>
                    {format.format(new Date(task.dueAt))} · {task.duration} minutos
                  </dd>
                </div>
                <div>
                  <dt className='text-muted-foreground'>Responsable</dt>
                  <dd>{personName(task.owner)}</dd>
                </div>
                {task.completedAt && (
                  <div>
                    <dt className='text-muted-foreground'>Completada el</dt>
                    <dd>{format.format(new Date(task.completedAt))}</dd>
                  </div>
                )}
              </dl>
              <div className='flex flex-wrap gap-2'>
                <LoadingButton
                  loading={action.pending && action.active === 'state'}
                  loadingLabel='Guardando estado…'
                  disabled={action.pending || query.isFetching}
                  onClick={() =>
                    void action.run(
                      async () => {
                        await crmRequest(`tasks/${task.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({
                            version: task.version,
                            completed: !task.completedAt
                          })
                        });
                        await refresh();
                      },
                      task.completedAt ? 'Tarea reactivada.' : 'Tarea completada.',
                      'state'
                    )
                  }
                >
                  {task.completedAt ? 'Reactivar tarea' : 'Completar tarea'}
                </LoadingButton>
                <Button
                  variant='outline'
                  disabled={action.pending || query.isFetching}
                  onClick={() => setEditing(true)}
                >
                  Editar tarea
                </Button>
                {task.leadId && (
                  <Button
                    variant='outline'
                    disabled={action.pending}
                    onClick={() => openLead(task.leadId!)}
                  >
                    Ver lead
                  </Button>
                )}
                <RefreshButton
                  fetching={query.isFetching}
                  disabled={action.pending}
                  onRefresh={() => void query.refetch()}
                />
              </div>
            </div>
            <Feedback error={action.error} message={action.message} pending={action.pending} />
            <div className='grid min-w-0 items-start gap-4 md:grid-cols-2'>
              <TaskNotesPanel
                actorId={actor.id}
                path={`tasks/${task.id}/notes`}
                title='Notas de la tarea'
                action={action}
              />
              {task.leadId ? (
                <TaskNotesPanel
                  key={task.leadId}
                  actorId={actor.id}
                  path={`leads/${task.leadId}/notes`}
                  title='Notas del lead'
                  action={action}
                />
              ) : (
                <p className='text-muted-foreground p-4 text-sm'>
                  Esta tarea no tiene un lead vinculado. Las notas se guardan en la tarea.
                </p>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
