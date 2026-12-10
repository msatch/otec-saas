#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { loadConfig, prefix } from '../lib/config/env';
import { createApp } from '../lib/app';

const app = new cdk.App();
createApp(app, loadConfig(app.node));
void prefix;
app.synth();
