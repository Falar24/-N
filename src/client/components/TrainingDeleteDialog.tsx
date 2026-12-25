import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { ApiError, apiRequest } from '../lib/api.ts';
import type { TrainingDeletionPreview } from '../../shared/training-deletion.ts';

export function TrainingDeleteDialog({ id, close, deleted }: {
  id: string; close: () => void; deleted: () => void;
}) {
  const { token, language, t, clearSession } = useAuth();
  const hr = language === 'hr';
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<TrainingDeletionPreview>();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const path = '/api/trainings/' + id;

  function message(e: unknown) {
    if (e instanceof ApiError && e.status === 403) return hr
      ? 'Nemate ovlasti za brisanje ovog treninga.' : 'You cannot delete this training.';
    if (e instanceof ApiError && e.status === 404) return hr
      ? 'Trening više nije dostupan.' : 'This training is no longer available.';
    return hr ? 'Nije moguće potvrditi stanje treninga. Osvježite popis.' : 'Cannot verify training status. Refresh the list.';
  }

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<TrainingDeletionPreview>(path + '/deletion-preview', {
      method: 'POST', token, signal: controller.signal, onUnauthorized: clearSession,
    }).then(result => {
      if (!controller.signal.aborted) setData(result);
    }).catch(e => {
      if (!controller.signal.aborted) setError(message(e));
    });
    return () => controller.abort();
  }, [path, token, attempt]);

  async function confirm() {
    if (!data || busy || (data.protected && !reason.trim())) return;
    setBusy(true);
    try {
      await apiRequest(path, { method: 'DELETE', token, onUnauthorized: clearSession,
        body: { revision: data.revision, reason: reason.trim() } });
      deleted();
    } catch (e) {
      setBusy(false);
      setData(undefined);
      setReason('');
      if (e instanceof ApiError && e.status === 409) {
        setError(hr ? 'Podaci su promijenjeni. Pregledajte ih i ponovno potvrdite brisanje.'
          : 'Records changed. Review them and confirm again.');
        setAttempt(n => n + 1);
      } else setError(message(e));
    }
  }

  const labels = {
    attendance: hr ? 'Prisutnost' : 'Attendance records',
    ratings: hr ? 'Ocjene treninga' : 'Training ratings',
    evaluations: hr ? 'Individualne evaluacije' : 'Individual evaluations',
    discipline: hr ? 'Disciplinski zapisi' : 'Discipline records',
    revisions: hr ? 'Potvrđene verzije sastava' : 'Confirmed roster versions',
    members: hr ? 'Članstva u svim verzijama' : 'Memberships across versions',
    baselines: hr ? 'Početne evaluacije polusezone' : 'Semester baselines',
  };
  return <dialog ref={dialog} aria-labelledby="delete-title" onCancel={e => busy ? e.preventDefault() : close()}
    className="m-auto w-[min(94vw,30rem)] max-h-[90dvh] overflow-y-auto rounded-xl bg-white p-5 text-slate-900 shadow-xl backdrop:bg-slate-950/60 dark:bg-slate-900 dark:text-slate-100">
    <h2 id="delete-title" className="text-lg font-bold">{t.trainings.confirmDeleteTitle}</h2>
    {error && <p role="alert" className="my-3 font-semibold">{error}</p>}
    {!data && !error && <p>{hr ? 'Učitavanje…' : 'Loading…'}</p>}
    {data && <div className="my-4 space-y-3 text-sm">
      <p className="break-words"><strong>{data.title}</strong> · {data.category} · {new Date(data.date + 'T12:00:00').toLocaleDateString(language)}</p>
      {data.protected ? <>
        <dl>{(Object.keys(labels) as Array<keyof typeof labels>).map(key =>
          <div key={key} className="flex justify-between gap-3 py-1"><dt>{labels[key]}</dt><dd className="font-bold">{data.counts[key]}</dd></div>)}</dl>
        <p className="font-semibold text-red-700 dark:text-red-300">{hr
          ? 'Trening i sve navedene evidencije trajno će se obrisati. Ovu radnju nije moguće poništiti.'
          : 'The training and all listed records will be permanently deleted. This cannot be undone.'}</p>
        <label className="block">{hr ? 'Razlog brisanja (obvezno)' : 'Reason for deletion (required)'}
          <textarea required disabled={busy} value={reason} onChange={e => setReason(e.target.value)}
            className="mt-1 block w-full rounded-lg border border-slate-400 bg-transparent p-2 text-base" /></label>
      </> : <p>{t.trainings.confirmDeleteMessage}</p>}
    </div>}
    <div className="mt-4 flex flex-wrap justify-end gap-2 text-sm font-semibold">
      <button type="button" disabled={busy} onClick={close} className="rounded-lg border px-4 py-3">{t.common.cancel}</button>
      {data && <button type="button" disabled={busy || (data.protected && !reason.trim())} onClick={confirm}
        className="rounded-lg bg-red-700 px-4 py-3 text-white hover:bg-red-800 disabled:opacity-50">
        {busy ? t.trainings.deleting : data.protected ? (hr ? 'Trajno obriši trening' : 'Permanently delete training') : t.trainings.confirmDeleteButton}
      </button>}
    </div>
  </dialog>;
}
