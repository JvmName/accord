import { loadConfigOrExit } from '../src/config';

const { NODE_ENV: ENV, LOG_LEVEL } = loadConfigOrExit();
const DEV = ENV == 'development';


export const CONSTANTS = {
    DEV,
    ENV,
    LOG_LEVEL,
} as const;
