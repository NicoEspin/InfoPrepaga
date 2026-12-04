'use client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { personName } from '@/features/crm/api';
import { Pagination } from '@/features/crm/components/shared';
import { useLeadProfile } from '@/features/lead-profile/components/lead-profile-provider';
import type { DuplicatePage } from '../api/types';

export const reviewDate = (value: string) =>
  new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'America/Argentina/Buenos_Aires'
  }).format(new Date(value));

export function DuplicateMatches({
  data,
  onPage,
  busy = false,
  onSelect,
  selectedId
}: {
  data: DuplicatePage;
  onPage: (page: number) => void;
  busy?: boolean;
  onSelect?: (id: string) => void;
  selectedId?: string;
}) {
  const { openLead } = useLeadProfile();
  return (
    <section aria-label='Leads con el mismo teléfono' className='grid min-w-0 gap-3'>
      <p role='status'>
        {data.total}{' '}
        {data.total === 1 ? 'lead con el mismo teléfono' : 'leads con el mismo teléfono'}
      </p>
      {data.items.map((lead) => (
        <Card key={lead.id}>
          <CardHeader>
            <CardTitle className='break-words'>{lead.name}</CardTitle>
          </CardHeader>
          <CardContent className='grid gap-3'>
            <dl className='grid gap-2 text-sm break-words sm:grid-cols-2'>
              <div>
                <dt className='text-muted-foreground'>Teléfono</dt>
                <dd>{lead.phone || 'Sin teléfono'}</dd>
              </div>
              <div className='min-w-0'>
                <dt className='text-muted-foreground'>Correo</dt>
                <dd className='break-words'>{lead.email || 'Sin correo'}</dd>
              </div>
              <div>
                <dt className='text-muted-foreground'>Origen</dt>
                <dd>{lead.source.name}</dd>
              </div>
              <div>
                <dt className='text-muted-foreground'>Estado</dt>
                <dd>
                  <Badge variant='secondary'>{statusLabel(lead.status)}</Badge>
                </dd>
              </div>
              <div>
                <dt className='text-muted-foreground'>Responsable</dt>
                <dd>{personName(lead.assignedTo)}</dd>
              </div>
              <div>
                <dt className='text-muted-foreground'>Creado</dt>
                <dd>{reviewDate(lead.createdAt)}</dd>
              </div>
            </dl>
            <div className='flex flex-wrap gap-2'>
              <Button
                type='button'
                variant='outline'
                disabled={busy}
                aria-label={`Ver ficha de ${lead.name}`}
                onClick={() => openLead(lead.id)}
              >
                Ver ficha
              </Button>
              {onSelect && (
                <Button
                  type='button'
                  variant={selectedId === lead.id ? 'default' : 'outline'}
                  aria-pressed={selectedId === lead.id}
                  disabled={busy}
                  onClick={() => onSelect(lead.id)}
                >
                  {selectedId === lead.id ? 'Lead elegido' : 'Elegir para sumar consulta'}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      ))}
      {data.total === 0 && (
        <p className='text-muted-foreground text-sm'>
          Ya no hay leads con este teléfono. Podés crear el lead o descartar la consulta.
        </p>
      )}
      <Pagination
        page={data.page}
        pageSize={data.pageSize}
        total={data.total}
        onPage={onPage}
        busy={busy}
      />
    </section>
  );
}

function statusLabel(status: string) {
  const labels: Record<string, string> = {
    NEW: 'Nuevo',
    NO_ANSWER: 'Sin respuesta',
    WHATSAPP: 'WhatsApp',
    OVER_BUDGET: 'Fuera de presupuesto',
    MEDICAL_PREEXISTENCE: 'Preexistencia médica',
    RETIRED: 'Jubilado',
    PROSPECT: 'Prospecto',
    OTHER_INTEREST: 'Otro interés',
    ALREADY_CONTRACTED: 'Ya contratado'
  };
  return labels[status] ?? status;
}
