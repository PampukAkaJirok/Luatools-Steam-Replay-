'use strict';

const { printReport } = require('../src/report');

if (!printReport()) process.exit(1);
