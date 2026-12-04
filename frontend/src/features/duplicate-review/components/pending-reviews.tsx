'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { LoadingButton } from '@/components/ui/loading-button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CrmError, useRefreshCrm } from '@/features/crm/api';
import {
  EmptyState,
  Feedback,
  LoadingState,
  Pagination,
  useAction
} from '@/features/crm/components/shared';
import { pendingReviewOptions, pendingReviewsOptions } from '../api/queries';
import { resolvePendingReview } from '../api/service';
import type { ReviewAction } from '../api/types';
import { DuplicateMatches, reviewDate } from './duplicate-matches';

export function PendingReviews({ actorId }: { actorId: string }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const list = useQuery(pendingReviewsOptions(actorId, page));
  return (
    <section aria-label='Consultas duplicadas de landing' className='grid gap-2'>
      <Button variant='outline' className='justify-self-start' onClick={() => setOpen(true)}>
        Revisar consultas duplicadas{list.data && !list.error ? ` (${list.data.total})` : ''}
      </Button>
      {!open && list.error && (
        <Feedback
          error={list.error}
          onRetry={() => void list.refetch()}
          retrying={list.isFetching}
        />
      )}
      <Dialog
        open={open}
        onOpenChange={(value) => {
          setOpen(value);
          if (!value) setSelected(null);
        }}
      >
        <DialogContent className='max-h-[85dvh] overflow-y-auto sm:max-w-3xl'>
          <DialogHeader>
            <DialogTitle>
              {selected ? 'Comparar consulta duplicada' : 'Consultas duplicadas pendientes'}
            </DialogTitle>
            <DialogDescription>
              Revisá los datos y elegí crear otro lead, sumar la consulta a una ficha existente o
              descartarla.
            </DialogDescription>
          </DialogHeader>
          {selected ? (
            <PendingReviewDetail
              key={selected}
              id={selected}
              actorId={actorId}
              onBack={() => setSelected(null)}
              onResolved={() => {
                setSelected(null);
                setPage(1);
              }}
            />
          ) : (
            <div className='grid gap-3'>
              {list.error ? (
                <Feedback
                  error={list.error}
                  onRetry={() => void list.refetch()}
                  retrying={list.isFetching}
                />
              ) : list.data ? (
                <>
                  {!list.data.total && (
                    <EmptyState
                      title='No hay consultas pendientes'
                      description='Las consultas que necesiten revisión aparecerán acá.'
                    />
                  )}
                  {list.data.items.map((item) => (
                    <Card key={item.id}>
                      <CardHeader>
                        <CardTitle className='break-words'>{item.name}</CardTitle>
                      </CardHeader>
                      <CardContent className='grid gap-3'>
                        <p className='text-sm'>
                          {item.phone} · {item.source.name} · {reviewDate(item.receivedAt)}
                        </p>
                        <Button
                          variant='outline'
                          className='justify-self-start'
                          aria-label={`Comparar y decidir sobre ${item.name}`}
                          onClick={() => setSelected(item.id)}
                        >
                          Comparar y decidir
                        </Button>
                      </CardContent>
                    </Card>
                  ))}
                  <Pagination
                    page={page}
                    pageSize={list.data.pageSize}
                    total={list.data.total}
                    onPage={setPage}
                    busy={list.isFetching}
                  />
                </>
              ) : (
                <LoadingState label='Cargando consultas pendientes…' />
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function PendingReviewDetail({
  id,
  actorId,
  onBack,
  onResolved
}: {
  id: string;
  actorId: string;
  onBack: () => void;
  onResolved: () => void;
}) {
  const [page, setPage] = useState(1);
  const [selection, setSelection] = useState<{ id: string; token: string } | null>(null);
  const detail = useQuery(pendingReviewOptions(actorId, id, page));
  const action = useAction();
  const refresh = useRefreshCrm();
  const data = detail.error ? undefined : detail.data;
  const selectedId = selection?.token === data?.matches.reviewToken ? selection?.id : undefined;
  const busy = action.pending || detail.isFetching;
  async function resolve(decision: ReviewAction) {
    if (!data) return;
    try {
      await resolvePendingReview(id, {
        version: data.inquiry.version,
        reviewToken: data.matches.reviewToken,
        action: decision,
        ...(decision === 'MERGE' && { leadId: selectedId })
      });
    } catch (error) {
      if (error instanceof CrmError && (error.status === 409 || error.status === 404)) {
        setSelection(null);
        await detail.refetch();
        void refresh();
      }
      throw error;
    }
    onResolved();
    await refresh();
  }
  return (
    <div className='grid gap-4' aria-busy={busy}>
      <Button
        variant='outline'
        className='justify-self-start'
        disabled={action.pending}
        onClick={onBack}
      >
        Volver a pendientes
      </Button>
      {detail.error ? (
        <Feedback
          error={detail.error}
          onRetry={() => void detail.refetch()}
          retrying={detail.isFetching}
        />
      ) : data ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Nueva consulta: {data.inquiry.name}</CardTitle>
            </CardHeader>
            <CardContent className='grid gap-2 text-sm'>
              <p>Teléfono: {data.inquiry.phone}</p>
              <p className='break-words'>Correo: {data.inquiry.email || 'Sin correo'}</p>
              <p>
                Origen: {data.inquiry.source.name} · {reviewDate(data.inquiry.receivedAt)}
              </p>
              <p>Estado: Pendiente de revisión · Responsable: Se define al crear o vincular.</p>
            </CardContent>
          </Card>
          <DuplicateMatches
            data={data.matches}
            onPage={setPage}
            busy={busy}
            selectedId={selectedId}
            onSelect={(leadId) => setSelection({ id: leadId, token: data.matches.reviewToken })}
          />
          <p className='text-muted-foreground text-sm'>
            Sumar la consulta agrega el envío al historial y conserva los datos, notas, tareas y
            responsable del lead elegido.
          </p>
          <Feedback error={action.error} />
          <div className='flex flex-wrap gap-2'>
            <LoadingButton
              disabled={busy || !selectedId}
              loading={action.pending && action.active === 'MERGE'}
              loadingLabel='Sumando consulta…'
              onClick={() =>
                void action.run(() => resolve('MERGE'), 'Consulta sumada al historial.', 'MERGE')
              }
            >
              Sumar consulta al lead elegido
            </LoadingButton>
            <LoadingButton
              variant='outline'
              disabled={busy}
              loading={action.pending && action.active === 'CREATE'}
              loadingLabel='Creando lead…'
              onClick={() => void action.run(() => resolve('CREATE'), 'Lead creado.', 'CREATE')}
            >
              Crear otro lead
            </LoadingButton>
            <LoadingButton
              variant='outline'
              disabled={busy}
              loading={action.pending && action.active === 'DISCARD'}
              loadingLabel='Descartando…'
              onClick={() =>
                void action.run(() => resolve('DISCARD'), 'Consulta descartada.', 'DISCARD')
              }
            >
              Descartar consulta
            </LoadingButton>
          </div>
        </>
      ) : (
        <LoadingState label='Comparando consulta…' />
      )}
    </div>
  );
}
