'use client';
import { useEffect, useRef, useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { checkPhoneDuplicates } from '@/features/duplicate-review/api/service';
import type { DuplicatePage } from '@/features/duplicate-review/api/types';
import { DuplicateMatches } from '@/features/duplicate-review/components/duplicate-matches';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import { FieldGroup } from '@/components/ui/field';
import { Button } from '@/components/ui/button';
import { LoadingButton } from '@/components/ui/loading-button';
import {
  type Catalogs,
  type Lead,
  type Seller,
  CrmError,
  crmRequest,
  personName,
  useCrmQuery,
  useIdentity,
  useRefreshCrm
} from '../api';
import { Feedback, SelectField, TextField, useAction } from './shared';

export function LeadForm({
  lead,
  catalogs,
  admin,
  onClose
}: {
  lead?: Lead;
  catalogs: Catalogs;
  admin: boolean;
  onClose: () => void;
}) {
  const action = useAction();
  const refresh = useRefreshCrm();
  const identity = useIdentity();
  const sellers = useCrmQuery<Seller[]>(identity.data?.id, 'users', admin && !lead);
  const responsibles =
    sellers.data?.filter(
      (seller) =>
        seller.isActive &&
        seller.roles.some((role) => ['ADMIN', 'VENDEDOR'].includes(role.role.name))
    ) ?? [];
  type Values = {
    name: string;
    phone: string;
    email: string;
    company: string;
    observations: string;
    sourceId?: string;
    assignedToId?: string;
  };
  const [review, setReview] = useState<{ values: Values; matches: DuplicatePage } | null>(null);
  const comparisonHeading = useRef<HTMLHeadingElement>(null);
  const formElement = useRef<HTMLFormElement>(null);
  const reviewing = Boolean(review);
  useEffect(() => {
    if (reviewing) comparisonHeading.current?.focus();
  }, [reviewing]);
  async function save(values: Values, reviewToken?: string) {
    try {
      await crmRequest(lead ? `leads/${lead.id}` : 'leads', {
        method: lead ? 'PATCH' : 'POST',
        body: JSON.stringify({ ...values, ...(lead ? { version: lead.version } : { reviewToken }) })
      });
    } catch (error) {
      if (!lead && error instanceof CrmError && error.status === 409) {
        const matches = await checkPhoneDuplicates(values.phone);
        setReview({ values, matches });
      }
      throw error;
    }
    await refresh();
    onClose();
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) onClose();
      }}
    >
      <DialogContent className='max-h-[85dvh] overflow-y-auto sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>{lead ? 'Editar lead' : 'Nuevo lead'}</DialogTitle>
          <DialogDescription>
            {lead
              ? 'Los cambios se guardan en el CRM.'
              : 'Elegí un responsable o usá el reparto automático configurado.'}
          </DialogDescription>
        </DialogHeader>
        {review && (
          <div className='grid gap-4' aria-busy={action.pending}>
            <h2 ref={comparisonHeading} tabIndex={-1} className='font-semibold'>
              Revisar teléfono duplicado
            </h2>
            <Alert>
              <AlertTitle>Este teléfono ya está registrado</AlertTitle>
              <AlertDescription>
                Compará las coincidencias antes de crear otro lead.
              </AlertDescription>
            </Alert>
            <dl className='grid gap-2 text-sm'>
              <div>
                <dt className='text-muted-foreground'>Nuevo lead</dt>
                <dd>{review.values.name}</dd>
              </div>
              <div>
                <dt className='text-muted-foreground'>Teléfono</dt>
                <dd>{review.values.phone}</dd>
              </div>
              <div>
                <dt className='text-muted-foreground'>Correo</dt>
                <dd className='break-words'>{review.values.email || 'Sin correo'}</dd>
              </div>
              <div>
                <dt className='text-muted-foreground'>Origen</dt>
                <dd>
                  {catalogs.sources.find((source) => source.id === review.values.sourceId)?.name}
                </dd>
              </div>
              <div>
                <dt className='text-muted-foreground'>Responsable</dt>
                <dd>
                  {review.values.assignedToId
                    ? personName(
                        responsibles.find((seller) => seller.id === review.values.assignedToId) ??
                          null
                      )
                    : 'Asignación automática'}
                </dd>
              </div>
            </dl>
            <DuplicateMatches
              data={review.matches}
              busy={action.pending}
              onPage={(page) => {
                void action.run(
                  async () =>
                    setReview({
                      ...review,
                      matches: await checkPhoneDuplicates(review.values.phone, page)
                    }),
                  ''
                );
              }}
            />
            <Feedback error={action.error} />
            <div className='flex flex-wrap gap-2'>
              <LoadingButton
                loading={action.pending}
                loadingLabel='Creando lead…'
                onClick={() => {
                  void action.run(
                    () => save(review.values, review.matches.reviewToken),
                    'Lead creado.'
                  );
                }}
              >
                Crear igualmente
              </LoadingButton>
              <Button
                variant='outline'
                disabled={action.pending}
                onClick={() => {
                  setReview(null);
                  requestAnimationFrame(() =>
                    formElement.current?.querySelector<HTMLInputElement>('input')?.focus()
                  );
                }}
              >
                Volver al formulario
              </Button>
              <Button variant='outline' disabled={action.pending} onClick={onClose}>
                Cancelar
              </Button>
            </div>
          </div>
        )}
        <form
          ref={formElement}
          hidden={reviewing}
          aria-busy={action.pending}
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            void action.run(async () => {
              const values = {
                name: String(data.get('name')),
                email: String(data.get('email') ?? ''),
                phone: String(data.get('phone') ?? ''),
                company: String(data.get('company') ?? ''),
                observations: String(data.get('observations') ?? ''),
                ...(admin && { sourceId: String(data.get('sourceId')) }),
                ...(admin && !lead && data.get('assignedToId')
                  ? { assignedToId: String(data.get('assignedToId')) }
                  : {})
              };
              if (!values.email.trim() && !values.phone.trim())
                throw new Error('Ingresá teléfono o correo.');
              if (!lead) {
                const matches = await checkPhoneDuplicates(values.phone);
                if (matches.total) {
                  setReview({ values, matches });
                  return;
                }
                await save(values, matches.reviewToken);
              } else await save(values);
            }, '');
          }}
        >
          <fieldset disabled={action.pending} className='min-w-0'>
            <FieldGroup>
              <TextField label='Nombre' name='name' value={lead?.name} required />
              <TextField
                label='Correo'
                name='email'
                type='email'
                value={lead?.email}
                maxLength={254}
              />
              <TextField label='Teléfono' name='phone' value={lead?.phone} maxLength={50} />
              <TextField label='Empresa' name='company' value={lead?.company} />
              <TextField
                label='Observaciones'
                name='observations'
                value={lead?.observations}
                maxLength={2000}
              />
              {admin && (
                <SelectField
                  label='Origen'
                  name='sourceId'
                  value={lead?.sourceId}
                  options={catalogs.sources.filter(
                    (source) => source.isActive || source.id === lead?.sourceId
                  )}
                  required
                />
              )}
              {admin && !lead && (
                <>
                  <SelectField
                    label='Responsable'
                    name='assignedToId'
                    disabled={sellers.isPending || (sellers.isError && !sellers.data)}
                    options={[
                      {
                        id: '',
                        name: sellers.isPending ? 'Cargando responsables…' : 'Asignación automática'
                      },
                      ...responsibles.map((seller) => ({ id: seller.id, name: personName(seller) }))
                    ]}
                  />
                  <Feedback error={sellers.error} />
                  {sellers.isError && (
                    <Button type='button' variant='outline' onClick={() => void sellers.refetch()}>
                      Reintentar cargar responsables
                    </Button>
                  )}
                </>
              )}
              <Feedback error={action.error} />
              <LoadingButton
                loading={action.pending}
                loadingLabel='Guardando lead…'
                disabled={
                  action.pending || (!lead && !catalogs.sources.some((source) => source.isActive))
                }
                type='submit'
              >
                Guardar lead
              </LoadingButton>
              <Button type='button' variant='outline' onClick={onClose}>
                Cancelar
              </Button>
            </FieldGroup>
          </fieldset>
        </form>
      </DialogContent>
    </Dialog>
  );
}
