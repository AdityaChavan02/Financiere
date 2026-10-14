import { DocumentsPanel } from "@/components/DocumentsPanel";
import { PageHeader } from "@/components/PageHeader";
import { Card, CardBody } from "@/components/ui/card";

export function DocumentsPage() {
  return (
    <>
      <PageHeader
        title="Documents"
        description="Everything you have stored, for the people you are allowed to see."
      />
      <Card>
        <CardBody className="pt-4">
          <DocumentsPanel />
        </CardBody>
      </Card>
    </>
  );
}
