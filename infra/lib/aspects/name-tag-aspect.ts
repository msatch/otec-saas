import * as cdk from 'aws-cdk-lib';
import { IConstruct } from 'constructs';

function toKebab(input: string): string {
  return input
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

function deriveResourceName(node: cdk.CfnResource): string {
  const stackPrefix = `${node.stack.node.path}/`;
  const relPath = node.node.path.startsWith(stackPrefix)
    ? node.node.path.slice(stackPrefix.length)
    : node.node.path;
  const segments = relPath
    .split('/')
    .filter((seg) => seg.length > 0 && seg !== 'Resource');
  const kebab = toKebab(segments.join('-'));
  return kebab.length > 0 ? kebab : toKebab(node.logicalId);
}

/**
 * Enforces mandatory tag "Name": "arrenda-stack-{resource_name}" on every
 * taggable CloudFormation resource in the stack without parent-tag collisions.
 */
export class NameTagAspect implements cdk.IAspect {
  public visit(node: IConstruct): void {
    if (!(node instanceof cdk.CfnResource)) {
      return;
    }
    const tagValue = `arrenda-stack-${deriveResourceName(node)}`;
    if (cdk.TagManager.isTaggable(node)) {
      node.tags.setTag('Name', tagValue, 300);
    } else if (cdk.TagManager.isTaggableV2(node)) {
      node.cdkTagManager.setTag('Name', tagValue, 300);
    }
  }
}
