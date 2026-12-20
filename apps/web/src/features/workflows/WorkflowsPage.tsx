import { useState } from "react"
import { useNavigate, useParams } from "react-router-dom"
import { useQuery } from "@tanstack/react-query"
import { workflowApi } from "@/api/resources"
import { EmptyState } from "@/components/EmptyState"
import { PageHeader } from "@/components/PageHeader"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { TemplateGalleryModal } from "./TemplateGalleryModal"

export const WorkflowsPage = () => {
  const { projectId = "" } = useParams()
  const navigate = useNavigate()
  const query = useQuery({
    queryKey: ["workflows", projectId],
    queryFn: () => workflowApi.list(projectId),
    enabled: Boolean(projectId),
  })
  const [open, setOpen] = useState(false)

  if (!projectId) {
    return <p className="text-sm">Select a project</p>
  }

  return (
    <div className="animate-aiw-fade-up space-y-4">
      <PageHeader title="Workflows" actionLabel="New workflow" onAction={() => setOpen(true)} />
      {query.data?.items.length === 0 ? (
        <EmptyState
          title="No workflows"
          description="Pick a ready-made template or start from a blank canvas."
          actionLabel="New workflow"
          onAction={() => setOpen(true)}
        />
      ) : (
        <div className="card-3d overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Published</TableHead>
                <TableHead>Updated</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {query.data?.items.map((workflow) => (
                <TableRow
                  key={workflow.workflowId}
                  className="cursor-pointer transition-colors hover:bg-accent/50"
                  tabIndex={0}
                  onClick={() => navigate(`/projects/${projectId}/workflows/${workflow.workflowId}`)}
                >
                  <TableCell className="font-medium">{workflow.name}</TableCell>
                  <TableCell>{workflow.latestVersion > 0 ? `v${workflow.latestVersion}` : "Draft"}</TableCell>
                  <TableCell>{new Date(workflow.updatedAt).toLocaleString()}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <TemplateGalleryModal projectId={projectId} open={open} onOpenChange={setOpen} />
    </div>
  )
}
