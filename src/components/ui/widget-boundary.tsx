"use client";

/**
 * Widget error boundary: a decorative widget (ambient visual,
 * emoji picker, chart) failing must never take the whole page
 * down. Renders nothing on error; the feature around it keeps
 * working.
 */
import * as React from "react";

export class WidgetBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    // Swallow: widget is decoration, page stays up.
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
