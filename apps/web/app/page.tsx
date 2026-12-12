import type { Metadata } from 'next';

export const metadata: Metadata = { title: '项目' };

export default function Projects() {
  return (
    <>
      <h1>项目</h1>
      <section className="surface empty" aria-label="项目列表">
        <p>暂无项目</p>
      </section>
    </>
  );
}
