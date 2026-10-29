import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { api } from "@/lib/api";

import { trl } from "@/lib/i18n";
interface Learned {
  id: string;
  text: string;
  intent: string;
  createdAt: string;
}

/** What Warren has learned from this household: the wordings it was told the meaning of. Kept on this computer; can be forgotten. */
export function LearnedCard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["agent-learned"], queryFn: () => api<{ learned: Learned[] }>("/api/agent/learned") });
  const forget = useMutation({
    mutationFn: (id: string | null) => api(id ? `/api/agent/learned/${id}` : "/api/agent/learned", { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["agent-learned"] }),
  });
  const items = q.data?.learned ?? [];
  return (
    <Card>
      <CardHeader
        title={trl("What Warren has learned from you")}
        description={trl("When Warren was not sure and you chose what you meant, it remembers those words so it understands them next time. This stays on this computer, is sealed, and is part of your backup.")}
      />
      <CardBody>
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{trl("Nothing yet. When Warren asks \"Did you mean ...?\" and you tap an answer, it will appear here.")}</p>
        ) : (
          <>
            <ul className="divide-y divide-border rounded-lg border border-border" aria-label={trl("Wordings Warren has learned")}>
              {items.map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{l.text}</span>
                    <span className="text-xs text-muted-foreground">{l.intent.replace(/_/g, " ")}</span>
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => forget.mutate(l.id)} aria-label={`Forget "${l.text}"`}>
                    {trl("Forget")}
                  </Button>
                </li>
              ))}
            </ul>
            <div className="mt-3">
              <Button size="sm" variant="secondary" onClick={() => forget.mutate(null)}>
                {trl("Forget everything")}
              </Button>
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}
