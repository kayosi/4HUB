export interface Resource { id: string; title: string; description: string | null; youtubeId: string; createdAt: string; courseId?: string | null }
export interface Course { id: string; title: string; description: string | null; level: string }
export interface AdminCourse extends Course { status: 'draft' | 'published'; sortOrder: number }
export interface AdminResource extends Resource { status: 'draft' | 'published'; sortOrder: number; updatedAt: string }
export type TrainingStatus = 'new' | 'contacted' | 'closed';
export interface TrainingRequest {
  id: string; name: string; email: string; phone: string | null; level: string; interest: string; message: string | null;
  status: TrainingStatus; isMember: boolean; createdAt: string;
}
export const LEVEL_OPTIONS = [['beginner', 'Beginner: new to trading'], ['intermediate', 'Intermediate: I have traded before'], ['advanced', 'Advanced: I trade regularly']] as const;
export const INTEREST_OPTIONS = [['both', 'Both: more resources and an instructor'], ['instructor', 'A personal instructor'], ['resources', 'More learning resources']] as const;
export const LEVEL_LABEL: Record<string, string> = { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced' };
export const INTEREST_LABEL: Record<string, string> = { both: 'Resources and instructor', instructor: 'Instructor', resources: 'More resources' };
