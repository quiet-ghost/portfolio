export interface EducationCertificate {
  title: string;
  provider: string;
  date: string;
  imagePath: string;
}

export interface EducationData {
  id: string;
  order: number;
  title: string;
  institution: string;
  term: string;
  status: "completed" | "in-progress" | "upcoming" | "cancelled" | "paused";
  kind: "course" | "certification";
  skills: string[];
  description: string;
  link?: string;
  hours?: number;
  certificate?: EducationCertificate;
}
