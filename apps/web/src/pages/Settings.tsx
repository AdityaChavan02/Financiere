import { Download, Monitor, Moon, Sun } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader } from "@/components/ui/card";
import { download } from "@/lib/api";
import { errorMessage, useMe } from "@/lib/queries";
import { type ThemeChoice, useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

export function SettingsPage() {
  const me = useMe();
  const { choice, setChoice } = useTheme();
  const options: { value: ThemeChoice; label: string; icon: typeof Sun }[] = [
    { value: "light", label: "Light", icon: Sun },
    { value: "dark", label: "Dark", icon: Moon },
    { value: "system", label: "Match my device", icon: Monitor },
  ];
  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Profile" />
          <CardBody>
            <dl className="space-y-3 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Name</dt>
                <dd className="font-medium">{me.data?.user.name}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Email</dt>
                <dd className="font-medium">{me.data?.user.email}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Role</dt>
                <dd>
                  <Badge tone="primary" className="capitalize">
                    {me.data?.user.role}
                  </Badge>
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Household currency</dt>
                <dd className="font-medium">{me.data?.household.currency}</dd>
              </div>
            </dl>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Appearance" description="Applies on this device." />
          <CardBody>
            <div role="radiogroup" aria-label="Theme" className="grid gap-2 sm:grid-cols-3">
              {options.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  role="radio"
                  aria-checked={choice === o.value}
                  onClick={() => setChoice(o.value)}
                  className={cn(
                    "flex min-h-20 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 text-sm font-medium transition-colors",
                    choice === o.value
                      ? "border-primary bg-primary-soft text-primary"
                      : "border-border hover:bg-accent",
                  )}
                >
                  <o.icon className="size-5" aria-hidden="true" />
                  {o.label}
                </button>
              ))}
            </div>
          </CardBody>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader
            title="Your data"
            description="Everything is stored on your own server. Export it whenever you like."
          />
          <CardBody className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={() =>
                void download("/api/export/backup.json", "financer-backup.json").catch((e) =>
                  toast.error(errorMessage(e)),
                )
              }
            >
              <Download aria-hidden="true" /> Download full backup (JSON)
            </Button>
            <Button
              variant="secondary"
              onClick={() =>
                void download("/api/export/transactions.xlsx", "financer-transactions.xlsx").catch((e) =>
                  toast.error(errorMessage(e)),
                )
              }
            >
              <Download aria-hidden="true" /> Transactions (Excel)
            </Button>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
