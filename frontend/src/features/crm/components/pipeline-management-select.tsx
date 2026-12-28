'use client';

import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Feedback, useAction } from './shared';
import { crmRequest, useRefreshCrm, type Lead } from '../api';

export function PipelineManagementSelect({
  lead,
  disabled = false
}: {
  lead: Pick<Lead, 'id' | 'name' | 'version' | 'managementClass' | 'assignedToId'>;
  disabled?: boolean;
}) {
  const action = useAction();

  const refresh = useRefreshCrm();

  const value = lead.managementClass ?? 'HISTORICAL';

  const reactivate = () =>
    action.run(async () => {
      try {
        await crmRequest(`pipeline/${lead.id}/reactivate`, {
          method: 'PATCH',
          body: JSON.stringify({ version: lead.version })
        });
      } finally {
        await refresh();
      }
    }, 'Lead incorporado al pipeline actual.');

  return (
    <div className='flex flex-col gap-1'>
      <NativeSelect
        size='sm'
        className='w-44'
        aria-label={`Gestión de ${lead.name}`}
        value={value}
        disabled={disabled || action.pending || value !== 'HISTORICAL' || !lead.assignedToId}
        title={
          !lead.assignedToId
            ? 'Asigná un responsable para reactivar'
            : 'Incorporar al pipeline actual conservando la etapa'
        }
        onChange={(event) => {
          if (event.target.value === 'ACTIVE') void reactivate();
        }}
      >
        {value !== 'ACTIVE' && (
          <NativeSelectOption value={value} disabled>
            {value === 'UNCLASSIFIED' ? 'Por clasificar' : 'Histórico'}
          </NativeSelectOption>
        )}
        <NativeSelectOption value='ACTIVE'>En gestión</NativeSelectOption>
      </NativeSelect>
      <Feedback error={action.error} message={action.message} />
    </div>
  );
}
