import type { ReportDocument } from '../../shared/reports.ts';

export interface ActiveReportPreview<Document = ReportDocument> {
  query: string;
  session: string | null;
  document: Document;
}

export function currentReportPreview<Document>(preview: ActiveReportPreview<Document> | null, query: string, session: string | null) {
  return preview?.query === query && preview.session === session ? preview : null;
}

export function requestReportPreview<Document>(
  load: () => Promise<Document>,
  onSuccess: (report: Document) => void,
  onError: (error: unknown) => void,
) {
  let active = true;
  void load().then((report) => { if (active) onSuccess(report); }, (error) => { if (active) onError(error); });
  return () => { active = false; };
}
