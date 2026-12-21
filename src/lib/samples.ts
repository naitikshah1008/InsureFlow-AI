import type { Coverage } from "@/domain/application";

/**
 * Synthetic submission packets for fictional startups. Each becomes a
 * multi-page PDF. Some are pre-loaded as demo data; the others are left for
 * uploading live through the applicant portal.
 */
export type SamplePacket = {
  slug: string;
  seed: boolean;
  form: {
    companyName: string;
    website: string;
    contactName: string;
    contactEmail: string;
    coverages: Coverage[];
    limit: number;
    retention: number;
  };
  pages: { title: string; body: string[] }[];
};

const questionnaire = (rows: [string, string][]) => rows.map(([q, a]) => `Q: ${q}\nA: ${a}`);

export const SAMPLES: SamplePacket[] = [
  {
    slug: "ledgerline",
    seed: true,
    form: {
      companyName: "Ledgerline",
      website: "https://ledgerline.example",
      contactName: "Priya Raman",
      contactEmail: "priya@ledgerline.example",
      coverages: ["tech_eo", "cyber"],
      limit: 1_000_000,
      retention: 25_000,
    },
    pages: [
      {
        title: "Company overview",
        body: [
          "Legal name: Ledgerline, Inc.",
          "Ledgerline is a B2B SaaS platform that automates month-end close for finance teams at mid-market companies. Customers connect their ERP and bank feeds, and Ledgerline reconciles transactions and drafts journal entries for review.",
          "We currently employ 34 full-time employees across San Francisco and Toronto.",
          "Ledgerline has raised a total of $12 million, including a Series A led by a top-tier venture firm in 2025.",
        ],
      },
      {
        title: "Financial summary",
        body: [
          "We closed fiscal year 2025 with $3.8 million in annual recurring revenue, up from $1.6 million the prior year.",
          "Net revenue retention was 128%. Gross margin was 81%.",
          "Our largest customer represents less than 6% of revenue.",
        ],
      },
      {
        title: "Security and compliance questionnaire",
        body: questionnaire([
          ["Does the company store or process personally identifiable information (PII)?", "Yes. Customer employee names and work emails, and vendor bank details."],
          ["Does the company store or process protected health information (PHI)?", "No."],
          ["What is the company's SOC 2 status?", "SOC 2 Type II report issued in March 2026."],
          ["Number of claims or incidents in the past five years?", "0"],
          ["Is multi-factor authentication enforced for all employees?", "Yes."],
        ]),
      },
    ],
  },
  {
    slug: "carebridge",
    seed: true,
    form: {
      companyName: "Carebridge Health AI",
      website: "https://carebridge.example",
      contactName: "Marcus Bell",
      contactEmail: "marcus@carebridge.example",
      coverages: ["tech_eo", "cyber"],
      limit: 2_000_000,
      retention: 10_000,
    },
    pages: [
      {
        title: "Company overview",
        body: [
          "Legal name: Carebridge Health AI, Inc.",
          "Carebridge builds AI scribing software for outpatient clinics. Our product listens to patient visits (with consent), drafts clinical notes, and syncs them to the clinic's electronic health record. We are a healthtech company serving 140 clinics.",
          "We are a team of roughly 25-30 people, mostly engineers and clinical specialists.",
          "To date we have raised $9.5 million across our seed and Series A rounds.",
        ],
      },
      {
        title: "Financial summary",
        body: [
          "We closed 2025 at $2.4M ARR. Revenue is contracted annually with clinic groups.",
          "Burn multiple is 1.4x and we have 26 months of runway.",
        ],
      },
      {
        title: "Security and compliance questionnaire",
        body: questionnaire([
          ["Does the company store or process personally identifiable information (PII)?", "Yes. Patient names, dates of birth and contact details."],
          ["Does the company store or process protected health information (PHI)?", "Yes. Clinical notes and visit audio from partner clinics. We sign BAAs with every customer."],
          ["What is the company's SOC 2 status?", "Not yet. We plan to begin a SOC 2 audit in 2027."],
          ["Number of claims or incidents in the past five years?", "One (1). A 2024 billing dispute with a clinic, settled for $18,000."],
          ["Is multi-factor authentication enforced for all employees?", "Yes, through Google Workspace."],
        ]),
      },
    ],
  },
  {
    slug: "tokenvault",
    seed: true,
    form: {
      companyName: "Tokenvault Labs",
      website: "https://tokenvault.example",
      contactName: "Dana Kim",
      contactEmail: "dana@tokenvault.example",
      coverages: ["cyber"],
      limit: 3_000_000,
      retention: 50_000,
    },
    pages: [
      {
        title: "Company overview",
        body: [
          "Legal name: Tokenvault Labs, LLC",
          "Tokenvault provides institutional custody for crypto and digital assets, including multi-party computation wallets and staking services.",
          "We have 61 employees.",
          "Tokenvault has raised a total of $40 million.",
        ],
      },
      {
        title: "Financial summary",
        body: ["Annual revenue for 2025 was $14.2 million, primarily custody and staking fees."],
      },
      {
        title: "Security and compliance questionnaire",
        body: questionnaire([
          ["Does the company store or process personally identifiable information (PII)?", "Yes. KYC records for institutional clients."],
          ["Does the company store or process protected health information (PHI)?", "No."],
          ["What is the company's SOC 2 status?", "SOC 2 Type II."],
          ["Number of claims or incidents in the past five years?", "0"],
        ]),
      },
    ],
  },
  {
    slug: "fieldnote",
    seed: true,
    form: {
      companyName: "Fieldnote Analytics",
      website: "https://fieldnote.example",
      contactName: "Sam Ortiz",
      contactEmail: "sam@fieldnote.example",
      coverages: ["tech_eo"],
      limit: 2_000_000,
      retention: 10_000,
    },
    pages: [
      {
        title: "Company overview",
        body: [
          "Legal name: Fieldnote Analytics, Inc.",
          "Fieldnote is a developer tool: an SDK and API that lets engineering teams add product analytics to their apps in a few lines of code.",
          "We have 11 employees, all remote.",
          "We raised a total of $3.2 million in a seed round.",
        ],
      },
      {
        title: "Financial summary",
        body: ["Annual recurring revenue reached $900K in December 2025."],
      },
      {
        title: "Security and compliance questionnaire",
        body: questionnaire([
          ["Does the company store or process personally identifiable information (PII)?", "Yes. End-user email addresses, if customers choose to send them."],
          ["Does the company store or process protected health information (PHI)?", "No."],
          ["What is the company's SOC 2 status?", "SOC 2 Type I completed in 2025."],
          ["Number of claims or incidents in the past five years?", "0"],
        ]),
      },
    ],
  },
  {
    slug: "parcelpath",
    seed: true,
    form: {
      companyName: "Parcelpath Commerce",
      website: "https://parcelpath.example",
      contactName: "Lena Fischer",
      contactEmail: "lena@parcelpath.example",
      coverages: ["tech_eo", "cyber"],
      limit: 3_000_000,
      retention: 25_000,
    },
    pages: [
      {
        title: "Company overview",
        body: [
          "Legal name: Parcelpath Commerce, Inc.",
          "Parcelpath is an e-commerce platform that gives independent merchants checkout, shipping labels and returns management.",
          "Parcelpath has 140 employees.",
          "The company has raised a total of $48 million.",
        ],
      },
      {
        title: "Financial summary",
        body: ["Revenue for fiscal 2025 was $26.5 million, driven by payment and shipping take rates."],
      },
      {
        title: "Security and compliance questionnaire",
        body: questionnaire([
          ["Does the company store or process personally identifiable information (PII)?", "Yes. Shopper names, shipping addresses and order history."],
          ["Does the company store or process protected health information (PHI)?", "No."],
          ["What is the company's SOC 2 status?", "In progress. Type I fieldwork starts in February 2027."],
          ["Number of claims or incidents in the past five years?", "0"],
        ]),
      },
    ],
  },
  {
    slug: "northpine",
    seed: false,
    form: {
      companyName: "Northpine Payments",
      website: "https://northpine.example",
      contactName: "Alex Chen",
      contactEmail: "alex@northpine.example",
      coverages: ["tech_eo", "cyber"],
      limit: 1_000_000,
      retention: 25_000,
    },
    pages: [
      {
        title: "Company overview",
        body: [
          "Legal name: Northpine Payments, Inc.",
          "Northpine is a fintech company that offers embedded payments and payouts APIs for vertical SaaS platforms.",
          "We have 48 employees.",
          "Northpine has raised a total of $22 million.",
        ],
      },
      {
        title: "Financial summary",
        body: ["We finished 2025 with $6.2 million in annual recurring revenue."],
      },
      {
        title: "Security and compliance questionnaire",
        body: questionnaire([
          ["Does the company store or process personally identifiable information (PII)?", "Yes. Merchant owner details and bank account information."],
          ["Does the company store or process protected health information (PHI)?", "No."],
          ["What is the company's SOC 2 status?", "SOC 2 Type II, renewed annually."],
          ["Number of claims or incidents in the past five years?", "0"],
        ]),
      },
    ],
  },
  {
    slug: "brightwave",
    seed: false,
    form: {
      companyName: "Brightwave Robotics",
      website: "https://brightwave.example",
      contactName: "Jordan Patel",
      contactEmail: "jordan@brightwave.example",
      coverages: ["tech_eo"],
      limit: 5_000_000,
      retention: 50_000,
    },
    pages: [
      {
        title: "Company overview",
        body: [
          "Legal name: Brightwave Robotics, Inc.",
          "Brightwave builds machine learning models and software that let warehouse robots pick mixed items. We license our AI software to robotics manufacturers.",
          "Brightwave employs 72 people in Pittsburgh and Austin.",
          "We have raised a total of $31 million.",
        ],
      },
      {
        title: "Financial summary",
        body: ["Software licensing revenue in 2025 was $7.4 million."],
      },
      {
        title: "Security and compliance questionnaire",
        body: questionnaire([
          ["Does the company store or process personally identifiable information (PII)?", "Only employee data. No customer PII."],
          ["Does the company store or process protected health information (PHI)?", "No."],
          ["What is the company's SOC 2 status?", "SOC 2 Type I."],
          ["Number of claims or incidents in the past five years?", "Two (2). Both were contract disputes over model performance, closed without payment."],
        ]),
      },
    ],
  },
];

export const getSample = (slug: string) => SAMPLES.find((s) => s.slug === slug);
