import type { Metadata } from 'next';
import Link from 'next/link';

import { Footer } from '@/components/footer';
import { privacyPage } from '@/lib/discovery';
import { siteConfig } from '@/lib/site';

export const metadata: Metadata = {
  title: privacyPage.title,
  description: privacyPage.description,
  alternates: {
    canonical: privacyPage.path,
  },
};

export default function PrivacyPage() {
  return (
    <div className="flex min-h-screen w-full flex-col bg-background">
      <main className="flex-1">
        <div className="container max-w-3xl px-4 py-10 md:px-6 md:py-12">
          <h1 className="font-headline text-3xl font-bold tracking-tight text-slate-950">
            {privacyPage.title}
          </h1>
          {privacyPage.intro.map((paragraph) => (
            <p key={paragraph} className="mt-3 text-base leading-7 text-slate-600">
              {paragraph}
            </p>
          ))}

          {privacyPage.sections.map((section) => (
            <section key={section.title} className="mt-6">
              <h2 className="font-headline text-xl font-bold text-slate-950">{section.title}</h2>
              {section.paragraphs.map((paragraph) => (
                <p key={paragraph} className="mt-2 text-base leading-7 text-slate-600">
                  {paragraph}
                </p>
              ))}
            </section>
          ))}

          <p className="mt-8 text-sm text-slate-500">
            <Link href="/" className="underline underline-offset-4" prefetch={false}>
              Back to CivicLens
            </Link>
            {' · '}
            <a href={siteConfig.contactUrl} className="underline underline-offset-4">
              Contact
            </a>
          </p>
        </div>
      </main>
      <Footer />
    </div>
  );
}
