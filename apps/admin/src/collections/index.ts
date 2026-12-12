import { Exams } from './Exams'
import { Media } from './Media'
import { Questions } from './Questions'
import { QuestionReports } from './QuestionReports'
import { Subjects } from './Subjects'
import { Topics } from './Topics'
import { Users } from './Users'

/** Every collection, in panel order; payload.config.ts and the access tests use the same list. */
export const collections = [Users, Exams, Subjects, Topics, Questions, QuestionReports, Media]
