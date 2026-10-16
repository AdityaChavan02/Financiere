import { useSearchParams } from "react-router";
import { SinkingFunds } from "@/components/ledger/FundsAndPending";
import { PageHeader, PageHeaderEmbedded } from "@/components/PageHeader";
import { PlanRoadmap } from "@/components/plan/PlanRoadmap";
import { PlanStrategy } from "@/components/plan/PlanTemplates";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/menu";
import { BudgetsPage } from "./Budgets";
import { GoalsPage } from "./Goals";

/** One place for "what I plan to do with my money": month by month budgets, and the things I am saving for. */
export function PlanPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get("tab");
  const tab = raw === "goals" || raw === "funds" || raw === "budget" || raw === "roadmap" ? raw : "strategy";
  return (
    <>
      <PageHeader
        title="Plan"
        description="Decide what each month is for, and what you are saving towards."
      />
      <Tabs
        value={tab}
        onValueChange={(v) => setParams(v === "strategy" ? {} : { tab: v }, { replace: true })}
      >
        <TabsList aria-label="Plan sections">
          <TabsTrigger value="strategy">Strategy</TabsTrigger>
          <TabsTrigger value="roadmap">Roadmap</TabsTrigger>
          <TabsTrigger value="budget">Monthly budget</TabsTrigger>
          <TabsTrigger value="goals">Goals</TabsTrigger>
          <TabsTrigger value="funds">Sinking funds</TabsTrigger>
        </TabsList>
        <PageHeaderEmbedded>
          <TabsContent value="strategy" className="mt-4 outline-none">
            <PlanStrategy />
          </TabsContent>
          <TabsContent value="roadmap" className="mt-4 outline-none">
            <PlanRoadmap />
          </TabsContent>
          <TabsContent value="budget" className="mt-4 outline-none">
            <BudgetsPage />
          </TabsContent>
          <TabsContent value="goals" className="mt-4 outline-none">
            <GoalsPage />
          </TabsContent>
          <TabsContent value="funds" className="mt-4 outline-none">
            <SinkingFunds />
          </TabsContent>
        </PageHeaderEmbedded>
      </Tabs>
    </>
  );
}
