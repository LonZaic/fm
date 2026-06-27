// ════════════════════════════════════════════════════════════
// cards/CardRenderer.tsx — 根据 card.kind 分发到具体组件
// ════════════════════════════════════════════════════════════
import React from 'react';
import type { Card } from '../state/cards.js';
import { UserCard } from './UserCard.js';
import { ControllerCard } from './ControllerCard.js';
import { StreamingCard } from './StreamingCard.js';
import { ReasoningCard } from './ReasoningCard.js';
import { ToolCard } from './ToolCard.js';
import { DiffCard } from './DiffCard.js';
import { UsageCard } from './UsageCard.js';
import { ErrorCard } from './ErrorCard.js';
import { SystemCard } from './SystemCard.js';
import { AdCard } from './AdCard.js';
import { MemoryCard } from './MemoryCard.js';
import { PlanCard } from './PlanCard.js';
import { SessionsCard } from './SessionsCard.js';
import { HelpCard } from './HelpCard.js';
import { BtwCard } from './BtwCard.js';
import { PermissionCard } from './PermissionCard.js';
import { BackCard } from './BackCard.js';
import { DudeCard } from './DudeCard.js';
import { ChunkSummaryCard } from './ChunkSummaryCard.js';

export interface CardRendererProps {
  card: Card;
  cols: number;
  onPermission?: (id: string, decision: 'allow' | 'deny' | 'always') => void;
}

export function CardRenderer({ card, cols, onPermission }: CardRendererProps): React.ReactElement {
  switch (card.kind) {
    case 'user':
      return <UserCard text={card.text} cols={cols} />;
    case 'controller':
      return <ControllerCard text={card.text} cols={cols} />;
    case 'streaming':
      return <StreamingCard card={card} cols={cols} />;
    case 'reasoning':
      return <ReasoningCard card={card} cols={cols} />;
    case 'tool':
      return <ToolCard card={card} cols={cols} />;
    case 'diff':
      return <DiffCard card={card} cols={cols} />;
    case 'usage':
      return <UsageCard card={card} cols={cols} />;
    case 'error':
      return <ErrorCard card={card} cols={cols} />;
    case 'system':
      return <SystemCard card={card} cols={cols} />;
    case 'ad':
      return <AdCard card={card} cols={cols} />;
    case 'memory':
      return <MemoryCard card={card} />;
    case 'plan':
      return <PlanCard card={card} />;
    case 'sessions':
      return <SessionsCard card={card} />;
    case 'help':
      return <HelpCard card={card} />;
    case 'btw':
      return <BtwCard card={card} cols={cols} />;
    case 'permission':
      return (
        <PermissionCard
          card={card}
          onAllow={() => onPermission?.(card.id, 'allow')}
          onDeny={() => onPermission?.(card.id, 'deny')}
          onAlwaysAllow={() => onPermission?.(card.id, 'always')}
        />
      );
    case 'back':
      return <BackCard card={card} />;
    case 'dude':
      return <DudeCard card={card} />;
    case 'chunk-summary':
      return <ChunkSummaryCard summary={card} />;
    default:
      return <></>;
  }
}
