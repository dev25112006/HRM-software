'use client';

import { useState, type FormEvent, type SVGProps } from 'react';
import type { DocumentCategory, EmployeeDocument } from '@/lib/employeeMockData';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';

const CATEGORY_MAP: Record<DocumentCategory, { id: string; label: string; variant: 'default' | 'success' | 'warning' | 'info' }> = {
  contract: { id: 'contract', label: 'Employment Contract', variant: 'default' },
  'id-proof': { id: 'id-proof', label: 'Identity Proof', variant: 'default' },
  tax: { id: 'tax', label: 'Tax Document', variant: 'default' },
  bank: { id: 'bank', label: 'Bank Details', variant: 'default' },
  certificate: { id: 'certificate', label: 'Certificate', variant: 'success' },
  other: { id: 'other', label: 'Other', variant: 'default' },
};

function IconUpload(props: SVGProps<SVGSVGElement>) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" {...props}><path strokeLinecap="round" strokeLinejoin="round" d="M12 16V4m0 0L7 9m5-5 5 5M5 14v5h14v-5" /></svg>;
}

function IconDownload(props: SVGProps<SVGSVGElement>) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" {...props}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v12m0 0 5-5m-5 5-5-5M5 20h14" /></svg>;
}

function IconTrash(props: SVGProps<SVGSVGElement>) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" {...props}><path strokeLinecap="round" strokeLinejoin="round" d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3" /></svg>;
}

function IconFile(props: SVGProps<SVGSVGElement>) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" {...props}><path strokeLinecap="round" strokeLinejoin="round" d="M6 3h8l5 5v13H6zM14 3v6h5M9 14h6m-6 4h6" /></svg>;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export default function EmployeeDocuments() {
  const [documents, setDocuments] = useState<EmployeeDocument[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<EmployeeDocument | null>(null);

  const handleUpload = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const file = e.currentTarget.elements.namedItem('file');
    if (!(file instanceof HTMLInputElement)) {
      setError('The file input is unavailable.');
      return;
    }
    const selectedFile = file.files?.item(0);
    if (!selectedFile) {
      setError('Please select a file to upload.');
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const ext = (selectedFile.name.split('.').pop() || 'pdf').toLowerCase();
      const now = new Date().toISOString();
      const newDoc: EmployeeDocument = {
        id: `doc-${Date.now()}`,
        name: selectedFile.name,
        category: 'other',
        fileName: `demo-${Date.now()}.${ext}`,
        fileType: selectedFile.type || 'application/pdf',
        fileSize: selectedFile.size,
        uploadedAt: now,
        url: `https://example.com/demo-files/${Date.now()}.${ext}`,
      };
      setDocuments((prev) => [newDoc, ...prev]);
      file.value = '';
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload document.');
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDocuments((prev) => prev.filter((d) => d.id !== deleteTarget.id));
    setDeleteTarget(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">Documents</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage employee documents. Files are stored in the browser demo and are not persisted to a backend.
          </p>
        </div>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Demo mode — uploads are local only</p>
          <form onSubmit={handleUpload} className="mt-2 flex gap-2">
            <Input
              type="file"
              name="file"
              label="Choose file"
              accept=".pdf,.doc,.docx,.png,.jpg,.jpeg"
              rightIcon={<IconUpload className="h-4 w-4" />}
              className="flex-1 max-w-xs"
            />
            <Button type="submit" disabled={uploading}>
              {uploading ? 'Uploading…' : 'Upload'}
            </Button>
          </form>
        </Card>
      </div>

      {error && <div className="rounded-xl border border-danger/20 bg-danger/5 px-4 py-3 text-sm text-danger" role="alert">{error}</div>}

      <div className="rounded-xl border border-border bg-card shadow-card">
        {documents.length > 0 ? (
          <table className="min-w-full divide-y divide-border text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th scope="col" className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">Name</th>
                <th scope="col" className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">Category</th>
                <th scope="col" className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">File type / size</th>
                <th scope="col" className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">Uploaded</th>
                <th scope="col" className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-muted-foreground">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {documents.map((doc) => {
                const cat = CATEGORY_MAP[doc.category] ?? CATEGORY_MAP.other;
                return (
                  <tr key={doc.id}>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                          <IconFile className="h-4 w-4" />
                        </span>
                        <span className="text-sm font-medium text-foreground">{doc.name}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={cat.variant}>{cat.label}</Badge>
                    </td>
                    <td className="px-4 py-3 text-sm text-foreground">{doc.fileType} · {formatBytes(doc.fileSize)}</td>
                    <td className="px-4 py-3 text-sm text-muted-foreground">{formatDateDemo(doc.uploadedAt)}</td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex justify-end gap-2">
                        <Button variant="ghost" size="sm" aria-label={`Preview ${doc.name}`}>
                          <IconDownload className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="sm" aria-label={`Delete ${doc.name}`} onClick={() => setDeleteTarget(doc)}>
                          <IconTrash className="h-4 w-4" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="p-8 text-center">
            <EmptyState
              title="No documents"
              description="Upload a document to get started. Files are kept in demo mode only."
              action={<Button>Upload document</Button>}
            />
          </div>
        )}
      </div>

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-contain px-4 py-4 sm:items-center" role="dialog" aria-modal="true">
          <button type="button" className="absolute inset-0 bg-black/40" onClick={() => setDeleteTarget(null)} aria-label="Close" />
          <Card className="mx-auto my-auto max-h-[calc(100dvh_-_2rem)] w-full min-w-0 max-w-sm overflow-y-auto overscroll-contain">
            <h2 className="text-base font-semibold text-foreground">Delete document</h2>
            <p className="mt-1 text-sm text-muted-foreground">Are you sure you want to delete &quot;{deleteTarget.name}&quot;? This cannot be undone in demo mode.</p>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setDeleteTarget(null)}>Cancel</Button>
              <Button variant="danger" onClick={handleDelete}>Delete</Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

function formatDateDemo(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

// Demo documents are defined in employeeMockData.ts and injected at runtime.
// Each EmployeeDocument includes: name, category, uploadedAt, fileType, fileSize, url.
