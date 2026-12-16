import { Exams } from './Exams'
import { KruSettings } from './KruSettings'
import { Lessons } from './Lessons'
import { Media } from './Media'
import { PracticeSets } from './PracticeSets'
import { Questions } from './Questions'
import { Subjects } from './Subjects'
import { Topics } from './Topics'
import { Users } from './Users'

/** Every collection, in panel order; payload.config.ts and the access tests use the same list. */
export const collections = [Users, Exams, Subjects, Topics, Questions, Lessons, PracticeSets, KruSettings, Media]
