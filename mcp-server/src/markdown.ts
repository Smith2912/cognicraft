import crypto from 'node:crypto';
import { autoLayoutNodes, recomputeEdgeHandles } from './layout.js';
import { EdgeData, NODE_HEIGHT, NODE_WIDTH, NodeData, NodeStatus, ProjectRecord } from './types.js';

const getNodeEmoji = (iconId?: string): string => {
  if (!iconId) return '📄';
  switch (iconId.toLowerCase()) {
    case 'github':
      return '🐙';
    case 'database':
      return '💾';
    case 'api':
      return '🔗';
    case 'frontend':
      return '🖥️';
    case 'bug':
      return '🐛';
    case 'feature':
      return '💡';
    case 'gear':
      return '⚙️';
    default:
      return '📄';
  }
};

const getStatusMarkdown = (status: NodeStatus): string => (status === NodeStatus.Done ? '[x]' : '[ ]');

const formatNodeDescriptionForSection = (description: string, indentLevel = 1): string => {
  const indent = '  '.repeat(indentLevel);
  return description
    .split('\n')
    .map((line) => `${indent}- ${line}`)
    .join('\n');
};

const renderNodeMarkdownRecursive = (
  node: NodeData,
  level: number,
  allNodes: NodeData[],
  allEdges: EdgeData[],
  renderedNodeIds: Set<string>,
  specialNodeIds: Set<string>
): string => {
  if (renderedNodeIds.has(node.id) || specialNodeIds.has(node.id)) {
    return '';
  }
  renderedNodeIds.add(node.id);

  const indent = '  '.repeat(level);
  let markdown = `${indent}${getStatusMarkdown(node.status)} **${node.title}**`;

  const details: string[] = [];
  if (node.iconId) details.push(`Icon: ${getNodeEmoji(node.iconId)}`);
  details.push(`Status: ${node.status}`);
  if (node.tags && node.tags.length > 0) details.push(`Tags: ${node.tags.join(', ')}`);

  markdown += ` (${details.join(', ')})\n`;

  if (node.githubIssueUrl) {
    markdown += `${indent}  - GitHub Issue: [View Issue](${node.githubIssueUrl})\n`;
  }

  if (node.claim) {
    const branchNote = node.claim.branch ? ` (branch: \`${node.claim.branch}\`)` : '';
    markdown += `${indent}  - Claimed by: \`${node.claim.agentId}\`${branchNote}\n`;
  }

  if (node.description) {
    node.description.split('\n').forEach((line) => {
      markdown += `${indent}  > ${line}\n`;
    });
  }

  if (node.acceptanceCriteria && node.acceptanceCriteria.length > 0) {
    markdown += `${indent}  - Acceptance Criteria:\n`;
    node.acceptanceCriteria.forEach((criterion) => {
      markdown += `${indent}    - [${criterion.done ? 'x' : ' '}] ${criterion.text}\n`;
    });
  }

  if (node.verification) {
    const statusLabel = node.verification.status.toUpperCase();
    const parts: string[] = [];
    if (node.verification.summary) parts.push(node.verification.summary);
    if (node.verification.command) parts.push(`\`${node.verification.command}\``);
    if (node.verification.filesTouched && node.verification.filesTouched.length > 0) {
      parts.push(`files: ${node.verification.filesTouched.join(', ')}`);
    }
    markdown += `${indent}  - Verification: **${statusLabel}**${parts.length ? ` — ${parts.join(' · ')}` : ''}\n`;
  }

  const childEdges = allEdges.filter((edge) => edge.sourceId === node.id);
  if (childEdges.length > 0) {
    const childNodes = childEdges
      .map((edge) => allNodes.find((n) => n.id === edge.targetId))
      .filter((n): n is NodeData => Boolean(n));
    const nonSpecialChildNodes = childNodes.filter((cn) => !specialNodeIds.has(cn.id));

    if (nonSpecialChildNodes.length > 0) {
      markdown += `${indent}  - Subtasks:\n`;
      nonSpecialChildNodes.forEach((childNode) => {
        markdown += renderNodeMarkdownRecursive(
          childNode,
          level + 2,
          allNodes,
          allEdges,
          renderedNodeIds,
          specialNodeIds
        );
      });
    }
  }
  markdown += '\n';
  return markdown;
};

export const generatePlanMarkdown = (
  project: Pick<ProjectRecord, 'name' | 'githubRepoUrl' | 'teamMemberUsernames'>,
  nodes: NodeData[],
  edges: EdgeData[]
): string => {
  let markdown = `# Project: ${project.name} - Development Specification\n`;
  if (project.githubRepoUrl) {
    markdown += `GitHub Repository: [${project.githubRepoUrl}](${project.githubRepoUrl})\n`;
  }
  if (project.teamMemberUsernames && project.teamMemberUsernames.length > 0) {
    markdown += `Team: ${project.teamMemberUsernames.join(', ')}\n`;
  }
  markdown += `Generated: ${new Date().toLocaleDateString()}\n`;
  markdown += '---\n';

  markdown += `
## Purpose of this Document
This document is intended as a comprehensive specification for the "${project.name}" project. It aims to provide sufficient detail to be used as a "one-shot" prompt for an advanced AI code generation tool, or as a detailed guide for a development team.
Details for sections like Core Technologies, Data Models, API Endpoints, etc., should be populated based on specific nodes created for these purposes (e.g., a node titled "Technology Stack" or "Data Model: User").
\n`;

  const specialNodeIds = new Set<string>();

  // 1. Core Technologies
  markdown += '## 1. Core Technologies\n';
  const techStackNode = nodes.find(
    (n) =>
      n.title.toLowerCase().includes('technology stack') ||
      n.title.toLowerCase().includes('tech stack')
  );
  if (techStackNode) {
    markdown += `${techStackNode.description}\n\n`;
    specialNodeIds.add(techStackNode.id);
  } else {
    markdown +=
      '(Placeholder: Describe core languages, frameworks, database, and other key technologies here. E.g., Node.js with Express.js, PostgreSQL, React, etc. Consider creating a node titled "Technology Stack" and detailing this information in its description.)\n\n';
  }

  // 2. Data Models
  markdown += '## 2. Data Models (Database Schema)\n';
  const dataModelNodes = nodes.filter(
    (n) => n.title.toLowerCase().startsWith('data model:') || n.title.toLowerCase().startsWith('schema:')
  );
  if (dataModelNodes.length > 0) {
    dataModelNodes.forEach((dmNode, index) => {
      const entityName = dmNode.title.split(/:(.*)/s)[1]?.trim() || 'Unknown Entity';
      markdown += `### 2.${index + 1}. ${entityName}\n`;
      markdown += `${formatNodeDescriptionForSection(dmNode.description)}\n\n`;
      specialNodeIds.add(dmNode.id);
    });
  } else {
    markdown +=
      '(Placeholder: Detail each data entity, its fields, types, relationships. E.g., Users table, Products table, etc. Create nodes titled "Data Model: [Entity Name]" or "Schema: [Entity Name]" with descriptions listing fields like \'id: UUID (PK)\', \'name: STRING\', etc.)\n\n';
  }

  // 3. API Endpoints
  markdown += '## 3. API Endpoints\n';
  const apiNodes = nodes.filter((n) => n.title.toLowerCase().startsWith('api:'));
  if (apiNodes.length > 0) {
    apiNodes.forEach((apiNode, index) => {
      const endpointName = apiNode.title.split(/:(.*)/s)[1]?.trim() || 'Unknown Endpoint';
      markdown += `### 3.${index + 1}. ${endpointName}\n`;
      markdown += `  - **Description:** ${apiNode.description.split('\n')[0]}\n`;
      if (apiNode.description.includes('\n')) {
        markdown += `  - **Details:**\n${formatNodeDescriptionForSection(
          apiNode.description.substring(apiNode.description.indexOf('\n') + 1),
          2
        )}\n`;
      }

      const childEdges = edges.filter((edge) => edge.sourceId === apiNode.id);
      if (childEdges.length > 0) {
        markdown += '  - **Implementation Subtasks:**\n';
        childEdges.forEach((edge) => {
          const childNode = nodes.find((n) => n.id === edge.targetId);
          if (childNode) {
            markdown += `    - ${getStatusMarkdown(childNode.status)} ${childNode.title}: ${
              childNode.description.split('\n')[0]
            }\n`;
          }
        });
      }
      markdown += '\n';
      specialNodeIds.add(apiNode.id);
    });
  } else {
    markdown +=
      '(Placeholder: Define all API endpoints, including HTTP method, path, request body, response structure, and purpose. Create nodes titled "API: [METHOD /path]" and detail these in their descriptions.)\n\n';
  }

  // 4. Authentication & Authorization
  markdown += '## 4. Authentication & Authorization\n';
  const authNode = nodes.find(
    (n) =>
      n.title.toLowerCase().includes('authentication') ||
      n.title.toLowerCase().includes('authorization') ||
      n.title.toLowerCase().includes('auth strategy')
  );
  if (authNode) {
    markdown += `${authNode.description}\n\n`;
    specialNodeIds.add(authNode.id);
  } else {
    markdown +=
      '(Placeholder: Describe the authentication mechanism (e.g., JWT, OAuth) and authorization rules (e.g., user roles, permissions). Create a node for this, e.g., "Authentication Strategy".)\n\n';
  }

  const considerationsNode = nodes.find(
    (n) =>
      n.title.toLowerCase().includes('considerations') ||
      n.title.toLowerCase().includes('future work')
  );
  if (considerationsNode) {
    specialNodeIds.add(considerationsNode.id);
  }

  // 5. Task Breakdown
  markdown += '## 5. Task Breakdown / Feature Implementation Plan\n\n';
  const renderedNodeIds = new Set<string>();
  const generalNodes = nodes.filter((node) => !specialNodeIds.has(node.id));
  const rootGeneralNodes = generalNodes.filter(
    (node) => !edges.some((edge) => edge.targetId === node.id && generalNodes.some((n) => n.id === edge.sourceId))
  );
  const nodesToRenderInitially =
    rootGeneralNodes.length > 0
      ? rootGeneralNodes
      : generalNodes.filter((n) => !edges.some((e) => e.targetId === n.id));

  nodesToRenderInitially.forEach((node) => {
    if (!renderedNodeIds.has(node.id)) {
      markdown += renderNodeMarkdownRecursive(node, 0, nodes, edges, renderedNodeIds, specialNodeIds);
    }
  });

  generalNodes.forEach((node) => {
    if (!renderedNodeIds.has(node.id)) {
      markdown += renderNodeMarkdownRecursive(node, 0, nodes, edges, renderedNodeIds, specialNodeIds);
    }
  });

  if (generalNodes.length === 0) {
    markdown += '(No general tasks defined or all tasks were categorized into specific sections above.)\n\n';
  }

  // 6. Key Considerations
  markdown += '## 6. Key Considerations & Future Work\n';
  if (considerationsNode) {
    markdown += `${considerationsNode.description}\n\n`;
  } else {
    markdown +=
      '(Placeholder: List any non-obvious design choices, potential challenges, or ideas for future enhancements. Create a node for this, e.g., "Key Considerations".)\n\n';
  }

  return markdown;
};

const isPlaceholderText = (text: string): boolean => {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (/^\(Placeholder:/i.test(trimmed)) return true;
  if (/^\(No general tasks defined/i.test(trimmed)) return true;
  return false;
};

const stripHeadingNumber = (heading: string): string =>
  heading.replace(/^\d+(?:\.\d+)*\.?\s*/, '').trim();

const cleanBulletPrefix = (line: string): string =>
  line.replace(/^\s*[-*]\s+/, '').trim();

const makeNode = (
  title: string,
  description: string,
  status: NodeStatus,
  iconId: string,
  tags: string[]
): NodeData => ({
  id: crypto.randomUUID(),
  x: 0,
  y: 0,
  title: title.trim() || 'Untitled',
  description: description.trim(),
  status,
  width: NODE_WIDTH,
  height: NODE_HEIGHT,
  iconId,
  tags,
});

export interface ParsedMarkdownGraph {
  nodes: NodeData[];
  edges: EdgeData[];
  inferredName?: string;
}

const parseTaskLine = (rawLine: string): { title: string; status: NodeStatus; description: string; tags: string[] } | null => {
  const match = rawLine.match(/^\s*(?:[-*]\s+)?\[([ xX])\]\s+(.*)$/);
  if (!match) return null;
  const done = match[1].toLowerCase() === 'x';
  let body = match[2].trim();
  let tags: string[] = [];

  // Strip exported metadata suffix like "(Icon: ..., Status: ..., Tags: A, B)"
  const metaMatch = body.match(/^(.*?)\s*\((?:Icon:|Status:|Tags:)[^)]*\)\s*$/);
  if (metaMatch) {
    body = metaMatch[1].trim();
    const tagsMatch = rawLine.match(/Tags:\s*([^)]*)\)/);
    if (tagsMatch) {
      tags = tagsMatch[1]
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
    }
  }

  // Handle "**Title** ..." or "Title: Description"
  const boldMatch = body.match(/^\*\*(.+?)\*\*(?:\s*[:—-]\s*(.*))?$/);
  if (boldMatch) {
    return {
      title: boldMatch[1].trim(),
      status: done ? NodeStatus.Done : NodeStatus.ToDo,
      description: (boldMatch[2] || '').trim(),
      tags,
    };
  }

  const colonIdx = body.indexOf(':');
  if (colonIdx > 0 && colonIdx < 80 && !body.startsWith('API:') && !body.startsWith('Data Model:') && !body.startsWith('Schema:')) {
    return {
      title: body.slice(0, colonIdx).trim(),
      status: done ? NodeStatus.Done : NodeStatus.ToDo,
      description: body.slice(colonIdx + 1).trim(),
      tags,
    };
  }

  return {
    title: body,
    status: done ? NodeStatus.Done : NodeStatus.ToDo,
    description: '',
    tags,
  };
};

interface MarkdownSection {
  heading: string;
  bodyLines: string[];
  subsections: Array<{ heading: string; bodyLines: string[] }>;
}

export const parseMarkdownToGraph = (markdown: string): ParsedMarkdownGraph => {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let inferredName: string | undefined;
  const sections: MarkdownSection[] = [];
  let currentSection: MarkdownSection | null = null;
  let currentSub: { heading: string; bodyLines: string[] } | null = null;

  for (const line of lines) {
    if (/^#\s+/.test(line) && !/^##/.test(line)) {
      if (!inferredName) {
        inferredName = line
          .replace(/^#\s+/, '')
          .replace(/^Project:\s*/i, '')
          .replace(/\s*-\s*Development Specification$/i, '')
          .trim();
      }
      continue;
    }

    if (/^##\s+/.test(line) && !/^###/.test(line)) {
      currentSection = {
        heading: line.replace(/^##\s+/, '').trim(),
        bodyLines: [],
        subsections: [],
      };
      sections.push(currentSection);
      currentSub = null;
      continue;
    }

    if (/^###\s+/.test(line) && currentSection) {
      currentSub = {
        heading: line.replace(/^###\s+/, '').trim(),
        bodyLines: [],
      };
      currentSection.subsections.push(currentSub);
      continue;
    }

    if (currentSub) {
      currentSub.bodyLines.push(line);
    } else if (currentSection) {
      currentSection.bodyLines.push(line);
    }
  }

  const nodes: NodeData[] = [];
  const edges: EdgeData[] = [];
  const linkEdge = (sourceId: string, targetId: string) => {
    edges.push({
      id: crypto.randomUUID(),
      sourceId,
      targetId,
      sourceHandle: 'bottom',
      targetHandle: 'top',
    });
  };

  for (const section of sections) {
    const cleanHeading = stripHeadingNumber(section.heading);
    const lowerHeading = cleanHeading.toLowerCase();

    if (lowerHeading === 'purpose of this document' || lowerHeading === 'purpose') {
      continue;
    }

    if (lowerHeading.includes('core technologies') || lowerHeading.includes('tech stack')) {
      const body = section.bodyLines.join('\n').trim();
      if (!isPlaceholderText(body)) {
        nodes.push(makeNode('Technology Stack', body, NodeStatus.ToDo, 'gear', ['Architecture']));
      }
      continue;
    }

    if (lowerHeading.includes('data model') || lowerHeading.includes('database schema')) {
      if (section.subsections.length > 0) {
        for (const sub of section.subsections) {
          const entity = stripHeadingNumber(sub.heading);
          const body = sub.bodyLines
            .filter((l) => l.trim().length > 0)
            .map(cleanBulletPrefix)
            .join('\n')
            .trim();
          if (!isPlaceholderText(body) && entity) {
            nodes.push(makeNode(`Data Model: ${entity}`, body, NodeStatus.ToDo, 'database', ['Database']));
          }
        }
      } else {
        const body = section.bodyLines.join('\n').trim();
        if (!isPlaceholderText(body)) {
          nodes.push(makeNode('Data Model: Overview', body, NodeStatus.ToDo, 'database', ['Database']));
        }
      }
      continue;
    }

    if (lowerHeading.includes('api endpoint')) {
      if (section.subsections.length > 0) {
        for (const sub of section.subsections) {
          const endpoint = stripHeadingNumber(sub.heading);
          const descLines: string[] = [];
          const subtaskLines: string[] = [];
          let inSubtasks = false;

          for (const line of sub.bodyLines) {
            if (/^\s*[-*]\s*\*\*Implementation Subtasks:\*\*/i.test(line)) {
              inSubtasks = true;
              continue;
            }
            if (inSubtasks) {
              const task = parseTaskLine(line);
              if (task) subtaskLines.push(line);
              continue;
            }
            const trimmed = line.trim();
            if (!trimmed || /^\*\*Details:\*\*/i.test(trimmed)) continue;
            const descMatch = trimmed.match(/^[-*]\s*\*\*Description:\*\*\s*(.*)$/i);
            descLines.push(descMatch ? descMatch[1].trim() : cleanBulletPrefix(trimmed));
          }

          if (endpoint) {
            const apiNode = makeNode(`API: ${endpoint}`, descLines.join('\n'), NodeStatus.ToDo, 'api', ['API']);
            nodes.push(apiNode);

            for (const subLine of subtaskLines) {
              const parsed = parseTaskLine(subLine);
              if (parsed) {
                const child = makeNode(
                  parsed.title,
                  parsed.description,
                  parsed.status,
                  'feature',
                  parsed.tags.length > 0 ? parsed.tags : ['API']
                );
                nodes.push(child);
                linkEdge(apiNode.id, child.id);
              }
            }
          }
        }
      } else {
        const body = section.bodyLines.join('\n').trim();
        if (!isPlaceholderText(body)) {
          nodes.push(makeNode('API: Endpoints', body, NodeStatus.ToDo, 'api', ['API']));
        }
      }
      continue;
    }

    if (lowerHeading.includes('authentication') || lowerHeading.includes('authorization')) {
      const body = section.bodyLines.join('\n').trim();
      if (!isPlaceholderText(body)) {
        nodes.push(makeNode('Authentication Strategy', body, NodeStatus.ToDo, 'github', ['Backend', 'Auth']));
      }
      continue;
    }

    if (lowerHeading.includes('key considerations') || lowerHeading.includes('future work')) {
      const body = section.bodyLines.join('\n').trim();
      if (!isPlaceholderText(body)) {
        nodes.push(makeNode('Key Considerations', body, NodeStatus.ToDo, 'feature', ['Research']));
      }
      continue;
    }

    // General task breakdown or arbitrary markdown sections
    const parseTaskBlock = (blockLines: string[], parentId?: string) => {
      const stack: Array<{ indent: number; node: NodeData }> = [];
      let lastNode: NodeData | null = null;
      const strayDesc: string[] = [];

      for (const line of blockLines) {
        if (!line.trim()) continue;
        if (/^\s*[-*]\s+Subtasks:\s*$/i.test(line)) continue;
        if (/^\s*[-*]\s+GitHub Issue:\s*/i.test(line) && lastNode) {
          const urlMatch = line.match(/\((https?:\/\/[^)]+)\)/);
          if (urlMatch) lastNode.githubIssueUrl = urlMatch[1];
          continue;
        }
        if (/^\s*>\s*/.test(line) && lastNode) {
          const quote = line.replace(/^\s*>\s?/, '').trim();
          lastNode.description = lastNode.description ? `${lastNode.description}\n${quote}` : quote;
          continue;
        }

        const parsed = parseTaskLine(line);
        if (parsed) {
          const indent = line.match(/^(\s*)/)?.[1].length ?? 0;
          const taskNode = makeNode(
            parsed.title,
            parsed.description,
            parsed.status,
            'feature',
            parsed.tags
          );
          nodes.push(taskNode);
          lastNode = taskNode;

          while (stack.length > 0 && stack[stack.length - 1].indent >= indent) {
            stack.pop();
          }

          if (stack.length > 0) {
            linkEdge(stack[stack.length - 1].node.id, taskNode.id);
          } else if (parentId) {
            linkEdge(parentId, taskNode.id);
          }
          stack.push({ indent, node: taskNode });
        } else {
          strayDesc.push(cleanBulletPrefix(line));
        }
      }

      return strayDesc;
    };

    if (lowerHeading.includes('task breakdown') || lowerHeading.includes('implementation plan')) {
      const nonPlaceholder = section.bodyLines.filter((l) => !isPlaceholderText(l));
      parseTaskBlock(nonPlaceholder);
      for (const sub of section.subsections) {
        const subTitle = stripHeadingNumber(sub.heading);
        const subNode = makeNode(subTitle, '', NodeStatus.ToDo, 'feature', []);
        nodes.push(subNode);
        const desc = parseTaskBlock(sub.bodyLines, subNode.id);
        if (desc.length > 0) {
          subNode.description = desc.join('\n');
        }
      }
      continue;
    }

    // Any other custom heading becomes a section node (with checklist children if present)
    const sectionBody = section.bodyLines.join('\n').trim();
    const hasChecklist = section.bodyLines.some((l) => parseTaskLine(l) !== null);
    if (!isPlaceholderText(sectionBody) || section.subsections.length > 0) {
      if (hasChecklist || section.subsections.length > 0) {
        const sectionNode = makeNode(cleanHeading, '', NodeStatus.ToDo, 'feature', []);
        nodes.push(sectionNode);
        const stray = parseTaskBlock(section.bodyLines, sectionNode.id);
        if (stray.length > 0) sectionNode.description = stray.join('\n');
        for (const sub of section.subsections) {
          const subTitle = stripHeadingNumber(sub.heading);
          const subNode = makeNode(subTitle, '', NodeStatus.ToDo, 'feature', []);
          nodes.push(subNode);
          linkEdge(sectionNode.id, subNode.id);
          const subStray = parseTaskBlock(sub.bodyLines, subNode.id);
          if (subStray.length > 0) subNode.description = subStray.join('\n');
        }
      } else {
        nodes.push(makeNode(cleanHeading, sectionBody, NodeStatus.ToDo, 'feature', []));
      }
    }
  }

  const laidOutNodes = autoLayoutNodes(nodes, edges);
  return {
    nodes: laidOutNodes,
    edges: recomputeEdgeHandles(laidOutNodes, edges),
    inferredName,
  };
};
