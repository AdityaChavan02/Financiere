import { DocumentsPanel } from "@/components/DocumentsPanel";
import { PageHeader } from "@/components/PageHeader";
import { Card, CardBody } from "@/components/ui/card";

import { trl } from "@/lib/i18n";
export function DocumentsPage() {
  return (
    <>
      <PageHeader
        title={trl("Documents")}
        description={trl("Everything you have stored, for the people you are allowed to see.")}
      />
      <Card>
        <CardBody className="pt-4">
          <DocumentsPanel />
        </CardBody>
      </Card>
    </>
  );
}
