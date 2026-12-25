import { useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useParams } from "react-router-dom"
import { Download, Globe, Lock, Plug, Plus, ShieldCheck, Trash2, Users } from "lucide-react"
import { toast } from "sonner"
import { customNodeApi } from "@/api/resources"
import type { CreateCustomNodeRequest, CustomNodeVisibility } from "@/api/types"
import { EmptyState } from "@/components/EmptyState"
import { PageHeader } from "@/components/PageHeader"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { MARKETPLACE_BLUEPRINTS, type MarketplaceConnectorBlueprint } from "./builtinConnectors"

const VISIBILITY_META: Record<
  CustomNodeVisibility,
  { label: string; icon: typeof Lock }
> = {
  PRIVATE: { label: "Private", icon: Lock },
  WORKSPACE: { label: "Workspace", icon: Users },
  PUBLIC_CATALOG: { label: "Public Catalog", icon: Globe },
}

const previewSlug = (raw: string) => {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
  return (slug || "connector").slice(0, 40)
}

export const ConnectorsPage = () => {
  const { projectId = "" } = useParams()
  const queryClient = useQueryClient()
  const [createOpen, setCreateOpen] = useState(false)
  const [displayName, setDisplayName] = useState("")
  const [description, setDescription] = useState("")
  const [category, setCategory] = useState("action")
  const [method, setMethod] = useState<"GET" | "POST" | "PUT" | "PATCH" | "DELETE">("POST")
  const [urlTemplate, setUrlTemplate] = useState("https://api.example.com/v1/items")
  const [headerAllowlistRaw, setHeaderAllowlistRaw] = useState("Authorization, Content-Type")
  const [timeoutSeconds, setTimeoutSeconds] = useState("30")
  const [requiresHeaderAuth, setRequiresHeaderAuth] = useState(true)
  const [visibility, setVisibility] = useState<CustomNodeVisibility>("PRIVATE")

  const connectorsQuery = useQuery({
    queryKey: ["custom-nodes", projectId],
    queryFn: () => customNodeApi.list(projectId),
    enabled: Boolean(projectId),
  })

  const createMutation = useMutation({
    mutationFn: (payload: CreateCustomNodeRequest) => customNodeApi.create(projectId, payload),
    onSuccess: (created) => {
      toast.success(`Connector "${created.displayName}" saved`, {
        description: `Ready in your builder palette as ${created.nodeType}.`,
      })
      void queryClient.invalidateQueries({ queryKey: ["custom-nodes", projectId] })
      setCreateOpen(false)
      setDisplayName("")
      setDescription("")
      setUrlTemplate("https://api.example.com/v1/items")
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to create connector")
    },
  })

  const visibilityMutation = useMutation({
    mutationFn: ({ id, next }: { id: string; next: CustomNodeVisibility }) =>
      customNodeApi.updateVisibility(projectId, id, next),
    onSuccess: () => {
      toast.success("Visibility updated")
      void queryClient.invalidateQueries({ queryKey: ["custom-nodes", projectId] })
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to update visibility")
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => customNodeApi.remove(projectId, id),
    onSuccess: () => {
      toast.success("Connector deleted")
      void queryClient.invalidateQueries({ queryKey: ["custom-nodes", projectId] })
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to delete connector")
    },
  })

  const parsedHeaders = useMemo(
    () =>
      headerAllowlistRaw
        .split(",")
        .map((h) => h.trim())
        .filter(Boolean),
    [headerAllowlistRaw],
  )

  const manifestPreview = useMemo(() => {
    const nodeType = `custom.${previewSlug(displayName || "my-connector")}@1`
    return {
      type: nodeType,
      display_name: displayName.trim() || "My Connector",
      description: description.trim() || "Declarative HTTP connector node",
      category,
      execution_owner: "execution-engine",
      inputs: [{ name: "body", direction: "input", required: false, cardinality: "optional", schema: { type: "object" } }],
      outputs: [{ name: "response", direction: "output", required: true, cardinality: "single", schema: { type: "object" } }],
      credential_slots: requiresHeaderAuth
        ? [{ name: "header_auth", credential_type: "http_header_auth", required: false }]
        : [],
      capabilities: {
        retryable: false,
        cancellable: true,
        side_effecting: true,
        execution_mode: "inline",
      },
      connector: {
        method,
        url_template: urlTemplate.trim(),
        header_allowlist: parsedHeaders,
        timeout_seconds: Math.max(1, Math.min(300, Number(timeoutSeconds) || 30)),
      },
    }
  }, [category, description, displayName, method, parsedHeaders, requiresHeaderAuth, timeoutSeconds, urlTemplate])

  const handleInstallBlueprint = (blueprint: MarketplaceConnectorBlueprint) => {
    createMutation.mutate(blueprint.request)
  }

  const handleCreateSubmit = () => {
    if (!displayName.trim()) {
      toast.error("Please give your connector a display name.")
      return
    }
    if (!urlTemplate.trim()) {
      toast.error("Please enter an HTTPS endpoint URL template.")
      return
    }
    createMutation.mutate({
      displayName: displayName.trim(),
      description: description.trim(),
      category,
      visibility,
      connector: {
        method,
        urlTemplate: urlTemplate.trim(),
        headerAllowlist: parsedHeaders,
        timeoutSeconds: Math.max(1, Math.min(300, Number(timeoutSeconds) || 30)),
        maxResponseBytes: 1_048_576,
        maxRedirects: 2,
        requiresHeaderAuth,
      },
    })
  }

  if (!projectId) {
    return <p className="text-sm">Select a project</p>
  }

  const connectors = connectorsQuery.data ?? []

  return (
    <div className="animate-aiw-fade-up space-y-4">
      <PageHeader
        title="Connectors & Marketplace"
        description="Build safe, contract-validated HTTP connector nodes (no arbitrary code) and share them across your workspace."
        actionLabel="Create Custom Connector"
        onAction={() => setCreateOpen(true)}
      />

      <div className="flex items-center gap-2 rounded-lg border border-primary/25 bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
        <ShieldCheck className="size-4 shrink-0 text-primary" />
        <span>
          All custom connectors validate against <code className="font-mono">manifest.schema.json</code> and execute via the hardened HTTP engine with SSRF protection and secrets-by-reference.
        </span>
      </div>

      <Tabs defaultValue="mine" className="space-y-4">
        <TabsList>
          <TabsTrigger value="mine">My Connectors ({connectors.length})</TabsTrigger>
          <TabsTrigger value="marketplace">Marketplace ({MARKETPLACE_BLUEPRINTS.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="mine" className="space-y-4">
          {connectors.length === 0 ? (
            <EmptyState
              title="No custom connectors yet"
              description="Create your own HTTP connector or install a ready-made blueprint from the Marketplace tab."
              actionLabel="Create Custom Connector"
              onAction={() => setCreateOpen(true)}
            />
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {connectors.map((node) => {
                const visKey = (node.visibility in VISIBILITY_META ? node.visibility : "PRIVATE") as CustomNodeVisibility
                const VisIcon = VISIBILITY_META[visKey].icon
                return (
                  <div key={node.id} className="card-3d flex flex-col gap-2.5 rounded-xl border bg-card p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Plug className="size-4 shrink-0 text-primary" />
                          <p className="truncate font-semibold">{node.displayName}</p>
                        </div>
                        <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">{node.nodeType}</p>
                      </div>
                      <Badge variant="outline" className="shrink-0 gap-1 text-[10px]">
                        <VisIcon className="size-3" />
                        {VISIBILITY_META[visKey].label}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {node.description || "Custom HTTP connector"}
                    </p>
                    <div className="rounded-md bg-muted/40 px-2.5 py-1.5 font-mono text-[10px]">
                      <span className="font-semibold text-primary">{node.connectorSpec.method}</span>{" "}
                      <span className="break-all text-muted-foreground">{node.connectorSpec.url_template}</span>
                    </div>
                    {node.ownedByProject ? (
                      <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                        <Select
                          value={visKey}
                          onValueChange={(next) =>
                            visibilityMutation.mutate({ id: node.id, next: next as CustomNodeVisibility })
                          }
                        >
                          <SelectTrigger className="h-8 w-40 text-xs" aria-label={`Visibility for ${node.displayName}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="PRIVATE">Private</SelectItem>
                              <SelectItem value="WORKSPACE">Workspace</SelectItem>
                              <SelectItem value="PUBLIC_CATALOG">Public Catalog</SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive hover:text-destructive"
                          disabled={deleteMutation.isPending}
                          onClick={() => deleteMutation.mutate(node.id)}
                          aria-label={`Delete ${node.displayName}`}
                        >
                          <Trash2 className="mr-1 size-3.5" />
                          Delete
                        </Button>
                      </div>
                    ) : (
                      <p className="mt-auto text-[10px] text-muted-foreground">
                        Shared from {node.visibility === "PUBLIC_CATALOG" ? "Public Catalog" : "Workspace"}
                      </p>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </TabsContent>

        <TabsContent value="marketplace" className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            {MARKETPLACE_BLUEPRINTS.map((blueprint) => (
              <div key={blueprint.id} className="card-3d flex flex-col gap-2.5 rounded-xl border bg-card p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <Badge variant="secondary" className="mb-1 text-[10px]">
                      {blueprint.vendor}
                    </Badge>
                    <p className="font-semibold">{blueprint.request.displayName}</p>
                  </div>
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {blueprint.request.connector.method}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">{blueprint.summary}</p>
                <p className="rounded-md bg-muted/40 px-2.5 py-1.5 font-mono text-[10px] break-all text-muted-foreground">
                  {blueprint.request.connector.urlTemplate}
                </p>
                <p className="text-[11px] text-muted-foreground">{blueprint.authHint}</p>
                <div className="mt-auto pt-1">
                  <Button
                    size="sm"
                    className="w-full"
                    disabled={createMutation.isPending}
                    onClick={() => handleInstallBlueprint(blueprint)}
                  >
                    <Download className="mr-1.5 size-3.5" />
                    Install to Project
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </TabsContent>
      </Tabs>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Create Custom Connector</DialogTitle>
            <DialogDescription>
              Define a declarative HTTP connector node. It appears immediately in the workflow builder palette.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="cn-name">Display name</Label>
                <Input
                  id="cn-name"
                  placeholder="e.g. Linear Create Issue"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cn-desc">Description</Label>
                <Textarea
                  id="cn-desc"
                  rows={2}
                  placeholder="What does this connector do?"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label htmlFor="cn-method">HTTP method</Label>
                  <Select value={method} onValueChange={(v) => setMethod(v as typeof method)}>
                    <SelectTrigger id="cn-method">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="GET">GET</SelectItem>
                        <SelectItem value="POST">POST</SelectItem>
                        <SelectItem value="PUT">PUT</SelectItem>
                        <SelectItem value="PATCH">PATCH</SelectItem>
                        <SelectItem value="DELETE">DELETE</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="cn-timeout">Timeout (sec)</Label>
                  <Input
                    id="cn-timeout"
                    type="number"
                    min={1}
                    max={300}
                    value={timeoutSeconds}
                    onChange={(e) => setTimeoutSeconds(e.target.value)}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="cn-url">HTTPS URL template</Label>
                <Input
                  id="cn-url"
                  className="font-mono text-xs"
                  placeholder="https://api.example.com/v1/{{resource}}"
                  value={urlTemplate}
                  onChange={(e) => setUrlTemplate(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cn-headers">Allowed headers (comma-separated)</Label>
                <Input
                  id="cn-headers"
                  className="font-mono text-xs"
                  value={headerAllowlistRaw}
                  onChange={(e) => setHeaderAllowlistRaw(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label htmlFor="cn-category">Category</Label>
                  <Select value={category} onValueChange={setCategory}>
                    <SelectTrigger id="cn-category">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="action">Action</SelectItem>
                        <SelectItem value="data">Data</SelectItem>
                        <SelectItem value="research">Research</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="cn-visibility">Visibility</Label>
                  <Select value={visibility} onValueChange={(v) => setVisibility(v as CustomNodeVisibility)}>
                    <SelectTrigger id="cn-visibility">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="PRIVATE">Private</SelectItem>
                        <SelectItem value="WORKSPACE">Workspace</SelectItem>
                        <SelectItem value="PUBLIC_CATALOG">Public Catalog</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="flex items-center justify-between rounded-md border px-3 py-2">
                <div>
                  <Label htmlFor="cn-auth" className="text-xs font-medium">Header authentication slot</Label>
                  <p className="text-[10px] text-muted-foreground">Adds an http_header_auth credential slot.</p>
                </div>
                <Switch
                  id="cn-auth"
                  checked={requiresHeaderAuth}
                  onCheckedChange={setRequiresHeaderAuth}
                />
              </div>
            </div>

            <div className="flex flex-col space-y-1.5">
              <Label>Live manifest JSON preview</Label>
              <pre className="max-h-[380px] flex-1 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-[10px] leading-relaxed">
                {JSON.stringify(manifestPreview, null, 2)}
              </pre>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button disabled={createMutation.isPending} onClick={handleCreateSubmit}>
              <Plus className="mr-1.5 size-3.5" />
              {createMutation.isPending ? "Saving…" : "Save Connector"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
