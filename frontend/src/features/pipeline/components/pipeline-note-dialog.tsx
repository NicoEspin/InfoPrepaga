'use client';

import { useId, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Icons } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog';
import { Field, FieldLabel } from '@/components/ui/field';
import { LoadingButton } from '@/components/ui/loading-button';
import { Textarea } from '@/components/ui/textarea';
import { crmRequest } from '@/features/crm/api';
import { Feedback } from '@/features/crm/components/shared';
import type { PipelineLead } from '../api/types';

export function PipelineNoteDialog({
  actorId,
  lead
}: {
  actorId: string;
  lead: Pick<PipelineLead, 'id' | 'name'>;
}) {
  const client = useQueryClient();
  const fieldId = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const saving = useRef(false);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  function changeOpen(nextOpen: boolean) {
    if (saving.current) return;
    if (!nextOpen) {
      setDraft('');
      setError(null);
    }
    setOpen(nextOpen);
  }

  async function saveNote(text: string) {
    if (saving.current || !text) return;
    saving.current = true;
    setPending(true);
    setError(null);
    try {
      await crmRequest(`leads/${lead.id}/notes`, {
        method: 'POST',
        body: JSON.stringify({ text })
      });
      await Promise.all([
        client.invalidateQueries({ queryKey: ['pipeline', actorId] }),
        client.invalidateQueries({ queryKey: ['crm', actorId] })
      ]);
      setDraft('');
      setOpen(false);
      toast.success('Nota guardada.');
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error('No se pudo guardar la nota.'));
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger
        render={<Button variant='ghost' size='icon-sm' className='shrink-0' />}
        aria-label={`Añadir nota a ${lead.name}`}
        title='Añadir nota'
      >
        <Icons.add aria-hidden='true' />
      </DialogTrigger>
      <DialogContent initialFocus={input} showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Nueva nota</DialogTitle>
          <DialogDescription className='wrap-anywhere'>{lead.name}</DialogDescription>
        </DialogHeader>
        <form
          className='grid gap-4'
          onSubmit={(event) => {
            event.preventDefault();
            void saveNote(draft.trim());
          }}
        >
          <Field>
            <FieldLabel htmlFor={fieldId}>Nota</FieldLabel>
            <Textarea
              id={fieldId}
              ref={input}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              required
              maxLength={500}
              readOnly={pending}
              aria-describedby={`${fieldId}-count`}
            />
            <span id={`${fieldId}-count`} className='text-muted-foreground text-xs'>
              {draft.length}/500 caracteres
            </span>
          </Field>
          <Feedback error={error} />
          <DialogFooter>
            <Button
              type='button'
              variant='outline'
              disabled={pending}
              onClick={() => changeOpen(false)}
            >
              Cancelar
            </Button>
            <LoadingButton
              type='submit'
              disabled={!draft.trim()}
              loading={pending}
              loadingLabel='Guardando nota.'
            >
              Guardar nota
            </LoadingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
