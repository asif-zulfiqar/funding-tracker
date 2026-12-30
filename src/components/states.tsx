// Loading and error states, used by the pages.

import { Header } from "./shell";

export function Problem({ title, text }: { title: string; text: string }) {
  return (
    <div role="alert" className="state">
      <p className="title">{title}</p>
      <p>{text}</p>
      {/* A plain link: a full page load is the retry. */}
      <a href="" className="btn">Try again</a>
    </div>
  );
}

const Bone = ({ height, width }: { height: number; width?: number | string }) => <div className="bone" style={{ height, width }} />;

export function ListLoading({ title }: { title: string }) {
  return (
    <>
      <Header title={title} />
      <div role="status" className="tools">
        <span className="sr-only">Loading…</span>
        <Bone height={40} />
        <Bone height={30} width="60%" />
        {Array.from({ length: 10 }, (_, i) => <Bone key={i} height={42} />)}
      </div>
    </>
  );
}

export function OverviewLoading() {
  return (
    <>
      <Header title="Overview" />
      <div role="status" className="overview">
        <span className="sr-only">Loading…</span>
        <div className="grid gap-4">
          <Bone height={65} width="min(360px, 100%)" />
          <Bone height={28} />
          {Array.from({ length: 6 }, (_, i) => <Bone key={i} height={52} />)}
        </div>
      </div>
    </>
  );
}
