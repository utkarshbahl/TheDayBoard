"use client";

/**
 * React Flow club connection graph from REAL existing data only:
 * category nodes -> the clubs in that category (the same grouping
 * the directory uses). No invented relationships. Lazy chunk,
 * pan/zoom on mobile + desktop, Cobalt styling.
 */
import { Background, Controls, type Edge, type Node, ReactFlow } from "@xyflow/react";
import * as React from "react";
import { CLUB_CATEGORIES, CLUBS } from "@/lib/data/clubs";

import "@xyflow/react/dist/style.css";
import "./club-graph.css";

export function buildClubGraph(): { nodes: Node[]; edges: Edge[] } {
  const nodes: Node[] = [];
  const edges: Edge[] = [];
  CLUB_CATEGORIES.forEach((category, categoryIndex) => {
    const clubs = CLUBS.filter((club) => club.category === category.id);
    const categoryY = categoryIndex * 340;
    nodes.push({
      id: `cat-${category.id}`,
      position: { x: 0, y: categoryY + clubs.length * 26 },
      data: { label: category.label },
      style: {
        background: "var(--cobalt-cta)",
        color: "var(--cobalt-cta-ink)",
        border: "1px solid var(--hairline)",
        borderRadius: 999,
        fontWeight: 800,
        padding: "10px 18px",
        width: 190,
      },
    });
    clubs.forEach((club, clubIndex) => {
      const id = `club-${club.name}`;
      nodes.push({
        id,
        position: { x: 320 + (clubIndex % 2) * 240, y: categoryY + Math.floor(clubIndex / 2) * 64 },
        data: { label: club.name },
        style: {
          background: "var(--cobalt-card)",
          color: "var(--cobalt-text)",
          border: "1px solid var(--hairline)",
          borderRadius: 16,
          fontWeight: 700,
          padding: "8px 14px",
          width: 215,
        },
      });
      edges.push({
        id: `edge-${category.id}-${club.name}`,
        source: `cat-${category.id}`,
        target: id,
        style: { stroke: "var(--cobalt-cta)", strokeWidth: 1.6 },
      });
    });
  });
  return { nodes, edges };
}

export function ClubGraph() {
  const { nodes, edges } = React.useMemo(buildClubGraph, []);
  return (
    <div
      className="h-[var(--dimension-graph)] w-full overflow-hidden rounded-[var(--radius)] border border-border bg-cobalt-inner shadow-depth-inner max700:h-[var(--dimension-graph-mobile)]"
      role="img"
      aria-label={`Club map: ${CLUB_CATEGORIES.length} categories connected to ${CLUBS.length} clubs. Drag to pan, pinch or scroll to zoom.`}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        fitView
        minZoom={0.25}
        maxZoom={1.8}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={26} size={1.4} color="var(--hairline)" />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
