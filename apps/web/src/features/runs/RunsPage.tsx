import { useNavigate, useParams } from "react-router-dom"
import { useQuery } from "@tanstack/react-query"
import { executionApi } from "@/api/resources"
import { PageHeader } from "@/components/PageHeader"
import { StatusBadge } from "@/components/StatusBadge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"

export const RunsPage = () => {
  const { projectId = "" } = useParams()
  const navigate = useNavigate()
  const query = useQuery({
    queryKey: ["runs", projectId],
    queryFn: () => executionApi.list(projectId),
    enabled: Boolean(projectId),
    refetchInterval: 4000,
  })

  if (!projectId) {
    return <p className="text-sm">Select a project</p>
  }

  return (
    <div className="animate-aiw-fade-up space-y-4">
      <PageHeader title="Runs" description="Live and historical workflow executions." />
      <div className="card-3d overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Started</TableHead>
              <TableHead>Run</TableHead>
              <TableHead>Workflow</TableHead>
              <TableHead>Mode</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {query.data?.items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="py-8 text-center text-sm text-muted-foreground">
                  No runs recorded yet. Open a workflow and click Run to start one.
                </TableCell>
              </TableRow>
            ) : null}
            {query.data?.items.map((run) => (
              <TableRow
                key={run.runId}
                className="cursor-pointer transition-colors hover:bg-accent/50"
                tabIndex={0}
                onClick={() => navigate(`/projects/${projectId}/runs/${run.runId}`)}
              >
                <TableCell>{new Date(run.createdAt).toLocaleString()}</TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">{run.runId.slice(0, 8)}</TableCell>
                <TableCell className="font-mono text-xs">{run.workflowId.slice(0, 8)}</TableCell>
                <TableCell className="capitalize">{run.mode}</TableCell>
                <TableCell>
                  <StatusBadge status={run.status} waitingReason={run.waitingReason} pauseState={run.pauseState} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
