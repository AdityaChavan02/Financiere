import { createContext, type ReactNode, useContext } from "react";

const Embedded = createContext(false);

/** Wrap a page that is shown inside another (a tab): its header becomes a section heading, not a second h1. */
export function PageHeaderEmbedded({ children }: { children: ReactNode }) {
  return <Embedded.Provider value={true}>{children}</Embedded.Provider>;
}

/** The single h1 of a page, with its description and primary actions. */
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  const embedded = useContext(Embedded);
  return (
    <div className={`${embedded ? "mb-4" : "mb-5"} flex flex-wrap items-end justify-between gap-3`}>
      <div className="min-w-0">
        {embedded ? (
          <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        ) : (
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        )}
        {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2 print:hidden">{actions}</div> : null}
    </div>
  );
}
