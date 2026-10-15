import { useSearchParams } from "react-router";
import { PageHeader, PageHeaderEmbedded } from "@/components/PageHeader";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/menu";
import { BudgetsPage } from "./Budgets";
import { GoalsPage } from "./Goals";

/** One place for "what I plan to do with my money": month by month budgets, and the things I am saving for. */
export function PlanPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "goals" ? "goals" : "budget";
  return (
    <>
      <PageHeader
        title="Plan"
        description="Decide what each month is for, and what you are saving towards."
      />
      <Tabs
        value={tab}
        onValueChange={(v) => setParams(v === "goals" ? { tab: "goals" } : {}, { replace: true })}
      >
        <TabsList aria-label="Plan sections">
          <TabsTrigger value="budget">Monthly budget</TabsTrigger>
          <TabsTrigger value="goals">Goals</TabsTrigger>
        </TabsList>
        <PageHeaderEmbedded>
          <TabsContent value="budget" className="mt-4 outline-none">
            <BudgetsPage />
          </TabsContent>
          <TabsContent value="goals" className="mt-4 outline-none">
            <GoalsPage />
          </TabsContent>
        </PageHeaderEmbedded>
      </Tabs>
    </>
  );
}
