// The only place the engine touches the data files. Everything else takes data as arguments.
import rawConstants from '../../../data/constants.json'
import type { Constants } from './constants.ts'

export const constants = rawConstants as unknown as Constants
