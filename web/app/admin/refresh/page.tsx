'use client';

import { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import {
  RefreshCw,
  CheckCircle,
  XCircle,
  AlertTriangle,
  ArrowLeft,
  Search,
  Download,
  History,
  RotateCcw,
  Beaker,
  ExternalLink,
} from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import {
  startResearch,
  getResearchStatus,
  applyDefaults,
  revertDefaults,
  getRefreshHistory,
} from '@/lib/api';
import type { ResearchComparison, ResearchProgress, RefreshHistoryEntry } from '@/lib/api';

type CategoryFilter = 'all' | 'Macro' | 'Bonds' | 'Equity' | 'Equity (GK)' | 'Alternatives';

export default function AdminRefreshPage() {
  const router = useRouter();
  const { user, isSuperUser } = useAuthStore();

  // Research state
  const [isResearching, setIsResearching] = useState(false);
  const [comparisons, setComparisons] = useState<ResearchComparison[]>([]);
  const [logId, setLogId] = useState<string | null>(null);
  const [researchedAt, setResearchedAt] = useState<string | null>(null);
  const [isTestMode, setIsTestMode] = useState(false);

  // Selection state
  const [accepted, setAccepted] = useState<Record<string, boolean>>({});

  // Filter state
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');

  // Apply state
  const [isApplying, setIsApplying] = useState(false);
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const [applyResult, setApplyResult] = useState<string | null>(null);

  // Revert state
  const [isReverting, setIsReverting] = useState(false);
  const [showRevertDialog, setShowRevertDialog] = useState(false);

  // History state
  const [history, setHistory] = useState<RefreshHistoryEntry[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  // Progress state (for background job polling)
  const [progress, setProgress] = useState<ResearchProgress | null>(null);

  // Error state
  const [error, setError] = useState<string | null>(null);
  // Batches that failed in a run that otherwise completed (label -> reason)
  const [failedBatches, setFailedBatches] = useState<Record<string, string>>({});

  // Check access
  useEffect(() => {
    if (!isSuperUser && user !== null) {
      router.push('/');
    }
  }, [isSuperUser, user, router]);

  // Load history on mount
  useEffect(() => {
    if (user?.email && isSuperUser) {
      loadHistory();
    }
  }, [user, isSuperUser]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadHistory = async () => {
    if (!user?.email) return;
    try {
      const data = await getRefreshHistory();
      setHistory(data.history);
      setHistoryError(null);
    } catch (err: any) {
      setHistoryError(err.message || 'Could not load the history');
    }
  };

  // Filtered comparisons
  const filteredComparisons = useMemo(() => {
    if (categoryFilter === 'all') return comparisons;
    return comparisons.filter((c) => c.category === categoryFilter);
  }, [comparisons, categoryFilter]);

  // Count accepted
  const acceptedCount = Object.values(accepted).filter(Boolean).length;
  const filteredAcceptedCount = filteredComparisons.filter((c) => accepted[c.key]).length;

  // Research handler — starts background job, then polls for progress
  const handleResearch = async (testMode: boolean) => {
    if (!user?.email) return;
    setError(null);
    setIsResearching(true);
    setIsTestMode(testMode);
    setComparisons([]);
    setFailedBatches({});
    setAccepted({});
    setApplyResult(null);
    setProgress(null);

    try {
      // 1. Start the background job (returns immediately)
      const { job_id } = await startResearch(testMode);

      // 2. Poll for status every 10 seconds
      const pollInterval = 10_000;
      const maxPolls = 120; // max ~20 minutes
      let polls = 0;

      while (polls < maxPolls) {
        await new Promise((r) => setTimeout(r, pollInterval));
        polls++;

        try {
          const status = await getResearchStatus(job_id);
          setProgress(status.progress);

          if (status.status === 'completed' && status.result) {
            setComparisons(status.result.comparisons);
            setFailedBatches(
              Object.fromEntries(
                (status.result.failed_batches ?? []).map((label) => [
                  label,
                  status.result?.batch_errors?.[label] ?? 'Unknown error',
                ])
              )
            );
            setLogId(status.result.log_id);
            setResearchedAt(status.result.researched_at);

            // Pre-select top 5 biggest changes
            const preSelected: Record<string, boolean> = {};
            status.result.comparisons.forEach((c, i) => {
              preSelected[c.key] = i < 5;
            });
            setAccepted(preSelected);
            break;
          }

          if (status.status === 'failed') {
            setError(status.error || 'Research failed');
            break;
          }

          // Still running — loop continues
        } catch (pollErr: any) {
          // Transient poll error — keep trying
          if (process.env.NODE_ENV === 'development') console.warn('Poll error:', pollErr.message);
        }
      }

      if (polls >= maxPolls) {
        setError('Research timed out after 20 minutes. Please try again.');
      }
    } catch (err: any) {
      setError(err.message || 'Failed to start research');
    } finally {
      setIsResearching(false);
      setProgress(null);
    }
  };

  // Toggle individual acceptance
  const toggleAccepted = (key: string) => {
    setAccepted((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Select all / deselect all
  const selectAll = () => {
    const newAccepted: Record<string, boolean> = { ...accepted };
    filteredComparisons.forEach((c) => {
      newAccepted[c.key] = true;
    });
    setAccepted(newAccepted);
  };

  const deselectAll = () => {
    const newAccepted: Record<string, boolean> = { ...accepted };
    filteredComparisons.forEach((c) => {
      newAccepted[c.key] = false;
    });
    setAccepted(newAccepted);
  };

  // Apply handler
  const handleApply = async () => {
    if (!user?.email) return;
    setShowConfirmDialog(false);
    setIsApplying(true);
    setError(null);

    const changes = comparisons
      .filter((c) => accepted[c.key] && c.suggested_value !== null)
      .map((c) => ({
        key: c.key,
        new_value: c.suggested_value!,
      }));

    try {
      const result = await applyDefaults(changes, isTestMode);
      const skipped = result.skipped?.length
        ? ` Skipped ${result.skipped.length} the model no longer uses (${result.skipped.join(', ')}).`
        : '';
      setApplyResult(
        `Successfully applied ${result.changes_applied} changes${isTestMode ? ' (Test Mode)' : ''}.${skipped}`
      );
      loadHistory();
    } catch (err: any) {
      setError(err.message || 'Failed to apply changes');
    } finally {
      setIsApplying(false);
    }
  };

  // Revert handler
  const handleRevert = async () => {
    if (!user?.email) return;
    setShowRevertDialog(false);
    setIsReverting(true);
    setError(null);

    try {
      await revertDefaults();
      setApplyResult('Reverted to original hardcoded defaults.');
      loadHistory();
    } catch (err: any) {
      setError(err.message || 'Failed to revert');
    } finally {
      setIsReverting(false);
    }
  };

  // Format value with unit
  const formatValue = (value: number | null, unit: string) => {
    if (value === null) return 'N/A';
    if (unit === '%') return `${value.toFixed(2)}%`;
    if (unit === 'x') return `${value.toFixed(1)}x`;
    if (unit === 'years') return `${value.toFixed(1)}y`;
    return value.toFixed(2);
  };

  // Confidence badge color
  const confidenceColor = (conf: string) => {
    if (conf === 'high') return 'default';
    if (conf === 'medium') return 'secondary';
    return 'destructive';
  };

  if (!isSuperUser) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Card className="p-8">
          <p className="text-slate-500">Access restricted to super users.</p>
          <Button variant="outline" className="mt-4" onClick={() => router.push('/')}>
            <ArrowLeft className="h-4 w-4 mr-2" /> Back to Dashboard
          </Button>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-[1400px] mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="sm" onClick={() => router.push('/')}>
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <h1 className="text-2xl font-bold text-slate-800">
              Quarterly Assumption Refresh
            </h1>
          </div>
          {researchedAt && (
            <p className="text-sm text-slate-500 mt-1 ml-12">
              Last researched: {new Date(researchedAt).toLocaleString()}
              {isTestMode && (
                <Badge variant="outline" className="ml-2 text-amber-600 border-amber-300">
                  Test Mode
                </Badge>
              )}
            </p>
          )}
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              // Reload on opening, so a failed first load doesn't stick
              if (!showHistory) loadHistory();
              setShowHistory(!showHistory);
            }}
          >
            <History className="h-4 w-4 mr-1" />
            History
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowRevertDialog(true)}
            disabled={isReverting}
          >
            <RotateCcw className="h-4 w-4 mr-1" />
            Revert to Original
          </Button>
        </div>
      </div>

      {/* Error Display */}
      {error && (
        <Card className="border-red-200 bg-red-50">
          <CardContent className="py-4 flex items-center gap-2">
            <XCircle className="h-5 w-5 text-red-500" />
            <p className="text-red-700 text-sm">{error}</p>
          </CardContent>
        </Card>
      )}

      {/* Success Display */}
      {applyResult && (
        <Card className="border-green-200 bg-green-50">
          <CardContent className="py-4 flex items-center gap-2">
            <CheckCircle className="h-5 w-5 text-green-500" />
            <p className="text-green-700 text-sm">{applyResult}</p>
          </CardContent>
        </Card>
      )}

      {/* Research Buttons */}
      {comparisons.length === 0 && !isResearching && (
        <Card>
          <CardContent className="py-12 text-center">
            <Search className="h-12 w-12 text-slate-300 mx-auto mb-4" />
            <h2 className="text-lg font-semibold text-slate-700 mb-2">
              Research Current Market Data
            </h2>
            <p className="text-sm text-slate-500 mb-6 max-w-md mx-auto">
              Use AI to research the latest published values for the default assumptions.
              The results will be compared against current defaults so you can review
              and selectively apply changes.
            </p>
            <div className="flex gap-3 justify-center">
              <Button onClick={() => handleResearch(false)} size="lg">
                <RefreshCw className="h-4 w-4 mr-2" />
                Research Current Market Data
              </Button>
              <Button variant="outline" onClick={() => handleResearch(true)} size="lg">
                <Beaker className="h-4 w-4 mr-2" />
                Simulate Refresh (Test Mode)
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Loading State with Progress */}
      {isResearching && (
        <Card>
          <CardContent className="py-12 text-center">
            <RefreshCw className="h-10 w-10 text-blue-500 mx-auto mb-4 animate-spin" />
            <h2 className="text-lg font-semibold text-slate-700 mb-2">
              Researching Market Data...
            </h2>

            {progress ? (
              <div className="max-w-md mx-auto mt-4 space-y-3">
                {/* Progress bar */}
                <div className="w-full bg-slate-200 rounded-full h-2.5">
                  <div
                    className="bg-blue-500 h-2.5 rounded-full transition-all duration-500"
                    style={{
                      width: `${Math.round((progress.completed_batches.length / progress.total_batches) * 100)}%`,
                    }}
                  />
                </div>

                {/* Current status text */}
                <p className="text-sm font-medium text-slate-600">
                  {progress.phase === 'waiting'
                    ? `Waiting before next batch... (rate limit cooldown)`
                    : progress.phase === 'starting'
                    ? 'Starting research...'
                    : `Batch ${progress.current_batch}/${progress.total_batches}: ${progress.current_label}`}
                </p>

                {/* Completed batches */}
                {progress.completed_batches.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 justify-center">
                    {progress.completed_batches.map((label) => (
                      <Badge key={label} variant="default" className="text-xs bg-green-100 text-green-700 border-green-300">
                        <CheckCircle className="h-3 w-3 mr-1" />
                        {label}
                      </Badge>
                    ))}
                    {progress.failed_batches.map((label) => (
                      <Badge
                        key={label}
                        variant="destructive"
                        className="text-xs"
                        title={progress.batch_errors?.[label]}
                      >
                        <XCircle className="h-3 w-3 mr-1" />
                        {label}
                      </Badge>
                    ))}
                  </div>
                )}

                {/* Why each failed batch failed */}
                {progress.failed_batches.length > 0 && progress.batch_errors && (
                  <div className="text-left text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2 space-y-1">
                    {progress.failed_batches.map((label) => (
                      <p key={label} className="break-words">
                        <span className="font-medium">{label}:</span>{' '}
                        {progress.batch_errors?.[label] ?? 'Unknown error'}
                      </p>
                    ))}
                  </div>
                )}

                <p className="text-xs text-slate-400">
                  {progress.completed_batches.length} of {progress.total_batches} batches complete
                </p>
              </div>
            ) : (
              <p className="text-sm text-slate-500">
                Starting AI research... this may take 8-10 minutes total.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Comparison Grid */}
      {comparisons.length > 0 && !isResearching && (
        <>
          {/* Batches that failed: their assumptions show the current value */}
          {Object.keys(failedBatches).length > 0 && (
            <Card className="border-amber-200 bg-amber-50">
              <CardContent className="py-3 text-sm text-amber-800 space-y-1">
                <p className="font-medium">
                  {Object.keys(failedBatches).length} research batch
                  {Object.keys(failedBatches).length === 1 ? '' : 'es'} failed. Their assumptions show the current
                  value with low confidence. Re-research to try again.
                </p>
                {Object.entries(failedBatches).map(([label, reason]) => (
                  <p key={label} className="text-xs break-words">
                    <span className="font-medium">{label}:</span> {reason}
                  </p>
                ))}
              </CardContent>
            </Card>
          )}

          {/* Controls Bar */}
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-3">
              {/* Category Filter */}
              <Select
                value={categoryFilter}
                onValueChange={(v) => setCategoryFilter(v as CategoryFilter)}
              >
                <SelectTrigger className="w-40">
                  <SelectValue placeholder="Filter by category" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Categories</SelectItem>
                  <SelectItem value="Macro">Macro</SelectItem>
                  <SelectItem value="Bonds">Bonds</SelectItem>
                  <SelectItem value="Equity">Equity</SelectItem>
                  <SelectItem value="Equity (GK)">Equity (GK)</SelectItem>
                  <SelectItem value="Alternatives">Alternatives</SelectItem>
                </SelectContent>
              </Select>

              <Separator orientation="vertical" className="h-6" />

              {/* Select All / Deselect All */}
              <Button variant="outline" size="sm" onClick={selectAll}>
                Select All
              </Button>
              <Button variant="outline" size="sm" onClick={deselectAll}>
                Deselect All
              </Button>

              <span className="text-sm text-slate-500">
                {filteredAcceptedCount} of {filteredComparisons.length} selected
              </span>
            </div>

            <div className="flex items-center gap-3">
              {/* Re-research */}
              <Button variant="outline" size="sm" onClick={() => handleResearch(isTestMode)}>
                <RefreshCw className="h-3 w-3 mr-1" />
                Re-research
              </Button>

              {/* Apply Button */}
              <Button
                onClick={() => setShowConfirmDialog(true)}
                disabled={acceptedCount === 0 || isApplying}
              >
                {isApplying ? (
                  <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                ) : (
                  <CheckCircle className="h-4 w-4 mr-2" />
                )}
                {isTestMode ? 'Apply (Test)' : 'Apply'} {acceptedCount} Changes
              </Button>
            </div>
          </div>

          {/* Table */}
          <Card>
            <ScrollArea className="max-h-[70vh]">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-8">#</TableHead>
                    <TableHead className="min-w-[200px]">Assumption</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead className="text-right">Current</TableHead>
                    <TableHead className="text-right">Suggested</TableHead>
                    <TableHead className="text-right">Diff</TableHead>
                    <TableHead>Source</TableHead>
                    <TableHead>Conf.</TableHead>
                    <TableHead className="text-center w-16">Accept</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredComparisons.map((c, i) => {
                    const isTopChange = i < 5 && categoryFilter === 'all';
                    return (
                      <TableRow
                        key={c.key}
                        className={isTopChange ? 'bg-amber-50/50' : ''}
                      >
                        <TableCell className="text-xs text-slate-400">{i + 1}</TableCell>
                        <TableCell>
                          <div>
                            <span className="font-medium text-sm">{c.display_name}</span>
                            {c.notes && (
                              <p className="text-xs text-slate-500 mt-0.5 max-w-[250px] truncate" title={c.notes}>
                                {c.notes}
                              </p>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-xs">
                            {c.subcategory}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm">
                          {formatValue(c.current_value, c.unit)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm font-medium">
                          {formatValue(c.suggested_value, c.unit)}
                        </TableCell>
                        <TableCell className="text-right">
                          <span
                            className={`font-mono text-sm font-medium ${
                              c.abs_diff > 0
                                ? 'text-red-600'
                                : c.abs_diff < 0
                                ? 'text-green-600'
                                : 'text-slate-400'
                            }`}
                          >
                            {c.abs_diff > 0 ? '+' : ''}
                            {c.abs_diff.toFixed(2)}
                          </span>
                        </TableCell>
                        <TableCell>
                          {c.source_url ? (
                            <a
                              href={c.source_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-xs text-blue-600 hover:text-blue-800 hover:underline max-w-[200px] truncate flex items-center gap-1"
                              title={c.source}
                            >
                              <span className="truncate">{c.source}</span>
                              <ExternalLink className="h-3 w-3 flex-shrink-0" />
                            </a>
                          ) : (
                            <p className="text-xs text-slate-500 max-w-[200px] truncate" title={c.source}>
                              {c.source}
                            </p>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge variant={confidenceColor(c.confidence)} className="text-xs">
                            {c.confidence}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-center">
                          <Switch
                            checked={!!accepted[c.key]}
                            onCheckedChange={() => toggleAccepted(c.key)}
                          />
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </ScrollArea>
          </Card>
        </>
      )}

      {/* History Panel */}
      {showHistory && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <History className="h-5 w-5" />
              Refresh History
            </CardTitle>
          </CardHeader>
          <CardContent>
            {historyError ? (
              <div className="flex items-center gap-3">
                <p className="text-sm text-red-600">Couldn&apos;t load the history: {historyError}</p>
                <Button variant="outline" size="sm" onClick={loadHistory}>
                  Try again
                </Button>
              </div>
            ) : history.length === 0 ? (
              <p className="text-sm text-slate-500">No refresh history found.</p>
            ) : (
              <div className="space-y-3">
                {history.map((entry) => {
                  // Values the admin typed in on the methodology page
                  const isManual =
                    Array.isArray(entry.applied_changes_json) &&
                    entry.applied_changes_json.length > 0 &&
                    entry.applied_changes_json.every((ch) => ch.source === 'manual');
                  return (
                  <div key={entry.id} className="p-3 rounded-lg bg-slate-50">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium">
                        {new Date(entry.initiated_at).toLocaleString()}
                      </p>
                      <p className="text-xs text-slate-500">
                        by {entry.initiated_by}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge
                        variant={
                          isManual
                            ? 'outline'
                            : entry.status === 'applied'
                            ? 'default'
                            : entry.status === 'test'
                            ? 'secondary'
                            : entry.status === 'pending'
                            ? 'outline'
                            : 'destructive'
                        }
                      >
                        {isManual ? 'manual edit' : entry.status}
                      </Badge>
                      {entry.applied_changes_json && !('action' in entry.applied_changes_json) && (
                        <span className="text-xs text-slate-500">
                          {Array.isArray(entry.applied_changes_json)
                            ? `${entry.applied_changes_json.length} changes`
                            : ''}
                        </span>
                      )}
                      {entry.applied_changes_json && 'action' in entry.applied_changes_json && (
                        <span className="text-xs text-slate-500">Reverted</span>
                      )}
                    </div>
                  </div>
                  {Array.isArray(entry.applied_changes_json) && entry.applied_changes_json.length > 0 && (
                    <details className="mt-2">
                      <summary className="text-xs text-slate-600 cursor-pointer select-none">
                        Show what changed
                      </summary>
                      <table className="mt-2 w-full text-xs">
                        <thead>
                          <tr className="text-left text-slate-500">
                            <th className="font-medium py-1 pr-2">Assumption</th>
                            <th className="font-medium py-1 pr-2 text-right">Before</th>
                            <th className="font-medium py-1 text-right">After</th>
                          </tr>
                        </thead>
                        <tbody>
                          {entry.applied_changes_json.map((ch) => {
                            const unit = ch.unit === '%' ? '%' : ch.unit ? ` ${ch.unit}` : '';
                            const fmt = (v: number | null | undefined) =>
                              v === null || v === undefined ? '—' : `${v}${unit}`;
                            return (
                              <tr key={ch.key} className="border-t border-slate-200">
                                <td className="py-1 pr-2">
                                  {ch.display_name ?? ch.key}
                                  {ch.also_applied_to?.length ? (
                                    <span className="text-slate-400"> (both equity models)</span>
                                  ) : null}
                                </td>
                                <td className="py-1 pr-2 text-right tabular-nums text-slate-500">
                                  {fmt(ch.old_value)}
                                </td>
                                <td className="py-1 text-right tabular-nums font-medium">{fmt(ch.new_value)}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </details>
                  )}
                  </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Confirm Apply Dialog */}
      <Dialog open={showConfirmDialog} onOpenChange={setShowConfirmDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {isTestMode ? 'Apply Changes (Test Mode)' : 'Apply Selected Changes'}
            </DialogTitle>
            <DialogDescription>
              You are about to update {acceptedCount} default assumption
              {acceptedCount !== 1 ? 's' : ''}.
              {isTestMode
                ? ' This is in test mode - you can revert to original defaults at any time.'
                : ' This will affect all users who see the default values.'}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[300px] overflow-y-auto space-y-1 py-2">
            {comparisons
              .filter((c) => accepted[c.key])
              .map((c) => (
                <div key={c.key} className="flex justify-between text-sm px-2 py-1 rounded hover:bg-slate-50">
                  <span className="text-slate-600">{c.display_name}</span>
                  <span className="font-mono">
                    {formatValue(c.current_value, c.unit)} {' \u2192 '}
                    <span className="font-medium">{formatValue(c.suggested_value, c.unit)}</span>
                  </span>
                </div>
              ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowConfirmDialog(false)}>
              Cancel
            </Button>
            <Button onClick={handleApply}>
              {isTestMode ? 'Apply (Test)' : 'Apply Changes'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm Revert Dialog */}
      <Dialog open={showRevertDialog} onOpenChange={setShowRevertDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Revert to Original Defaults</DialogTitle>
            <DialogDescription>
              This will remove all custom default values and revert to the original
              hardcoded defaults. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowRevertDialog(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleRevert}>
              <RotateCcw className="h-4 w-4 mr-2" />
              Revert to Original
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
