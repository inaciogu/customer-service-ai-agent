import winston from 'winston';
import config from '../config/env';

// Define log levels
const levels = {
  error: 0,
  warn: 1,
  info: 2,
  http: 3,
  debug: 4,
};

// Define level based on environment
const level = () => {
  const env = config.environment || 'development';
  const configLevel = config.logging?.level;
  
  if (configLevel) {
    return configLevel;
  }
  
  return env === 'development' ? 'debug' : 'http';
};

// Define colors for each level
const colors = {
  error: 'red',
  warn: 'yellow',
  info: 'green',
  http: 'magenta',
  debug: 'blue',
};

// Add colors to winston
winston.addColors(colors);

// Determine format based on configuration
const getFormat = () => {
  const formatType = config.logging?.format || 'text';
  
  const baseFormat = winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss:ms' }),
  );
  
  if (formatType === 'json') {
    return winston.format.combine(
      baseFormat,
      winston.format.json()
    );
  }
  
  // Default text format
  return winston.format.combine(
    baseFormat,
    winston.format.colorize({ all: true }),
    winston.format.printf(
      (info) => `${info.timestamp} ${info.level}: ${info.message}`
    )
  );
};

// Define transports
const transports = [
  new winston.transports.Console(),
  new winston.transports.File({
    filename: 'logs/error.log',
    level: 'error',
  }),
  new winston.transports.File({ filename: 'logs/all.log' }),
];

// Create the logger
const logger = winston.createLogger({
  level: level(),
  levels,
  format: getFormat(),
  transports,
});

export default logger; 