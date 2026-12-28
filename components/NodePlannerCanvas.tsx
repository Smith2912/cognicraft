
import React, { useState, useCallback, useRef, useEffect, useImperativeHandle, forwardRef, useMemo } from 'react';
import { NodeData, EdgeData, NodeGroup, NodeStatus, Point } from '../types';
import {
    NODE_WIDTH, NODE_HEIGHT,
    INITIAL_VIEWBOX_WIDTH, INITIAL_VIEWBOX_HEIGHT,
    MIN_SCALE, MAX_SCALE, ZOOM_SENSITIVITY, PAN_SENSITIVITY,
    MIN_NODE_WIDTH, MIN_NODE_HEIGHT,
    GRID_SIZE, COLORS
} from '../constants';
import { generateUuid } from '../services/id';
import { computeFocusLineage, computeGroupFrame } from '../services/graphUtils';
import NodeItem from './NodeItem';
import EdgeItem from './EdgeItem';
import CanvasMinimap from './CanvasMinimap';

export interface NodePlannerCanvasHandle {
  zoomInCanvas: () => void;
  zoomOutCanvas: () => void;
  resetZoom: () => void;
  fitView: (nodesToFit?: NodeData[]) => void;
  focusNode: (nodeId: string) => void;
  panToPoint: (x: number, y: number) => void;
}

interface NodePlannerCanvasProps {
  nodes: NodeData[];
  edges: EdgeData[];
  groups?: NodeGroup[];
  onToggleGroupCollapse?: (groupId: string) => void;
  focusPathMode?: boolean;
  showMinimap?: boolean;
  setNodes: (updater: React.SetStateAction<NodeData[]>) => void;
  setEdges: (updater: React.SetStateAction<EdgeData[]>) => void;
  selectedNodeIds: string[];
  setSelectedNodeIds: (updater: React.SetStateAction<string[]>) => void;
  selectedEdgeId: string | null;
  setSelectedEdgeId: (updater: React.SetStateAction<string | null>) => void;
  connectingInfo: { sourceId: string; sourceHandle: 'top' | 'bottom' | 'left' | 'right'; mousePosition: Point } | null;
  setConnectingInfo: (info: { sourceId: string; sourceHandle: 'top' | 'bottom' | 'left' | 'right'; mousePosition: Point } | null) => void;
  showGrid: boolean;
  onInteractionEnd: () => void;
  onCanvasDoubleClick: (position: Point) => void;
  onCanvasContextMenu: (clientX: number, clientY: number, svgX: number, svgY: number) => void;
  onEdgeContextMenu?: (clientX: number, clientY: number, edgeId: string) => void;
  onZoomChange?: (zoomPercent: number) => void;
}

const generateEdgeId = (): string => generateUuid();

const NodePlannerCanvas = forwardRef<NodePlannerCanvasHandle, NodePlannerCanvasProps>(({
  nodes,
  edges,
  groups = [],
  onToggleGroupCollapse,
  focusPathMode = false,
  showMinimap = true,
  setNodes,
  setEdges,
  selectedNodeIds,
  setSelectedNodeIds,
  selectedEdgeId,
  setSelectedEdgeId,
  connectingInfo,
  setConnectingInfo,
  showGrid,
  onInteractionEnd,
  onCanvasDoubleClick,
  onCanvasContextMenu,
  onEdgeContextMenu,
  onZoomChange,
}, ref) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const [viewBox, setViewBox] = useState<[number, number, number, number]>([
    -INITIAL_VIEWBOX_WIDTH / 2,
    -INITIAL_VIEWBOX_HEIGHT / 2,
    INITIAL_VIEWBOX_WIDTH,
    INITIAL_VIEWBOX_HEIGHT,
  ]);
  const [isPanning, setIsPanning] = useState(false);
  const [lastMousePosition, setLastMousePosition] = useState<Point | null>(null);

  const [draggingNodesInfo, setDraggingNodesInfo] = useState<Array<{ nodeId: string; offsetX: number; offsetY: number; initialX: number; initialY: number }> | null>(null);
  const [resizingNodeInfo, setResizingNodeInfo] = useState<{ nodeId: string; initialWidth: number; initialHeight: number; startX: number; startY: number; nodeStartX: number; nodeStartY: number } | null>(null);
  const [selectionRect, setSelectionRect] = useState<{ clientStartX: number; clientStartY: number; startX: number; startY: number; currentX: number; currentY: number } | null>(null);
  const dragStartClientPosRef = useRef<Point | null>(null);
  const didDragRef = useRef(false);
  const didResizeRef = useRef(false);


  const getMousePositionInSVG = useCallback((e: MouseEvent | React.MouseEvent): Point => {
    if (!svgRef.current) return { x: 0, y: 0 };
    const ctm = svgRef.current.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    return {
      x: (e.clientX - ctm.e) / ctm.a,
      y: (e.clientY - ctm.f) / ctm.d,
    };
  }, []);

  const applyZoom = useCallback((scaleFactor: number, anchorX?: number, anchorY?: number) => {
    setViewBox(currentViewBox => {
        const [vx, vy, vw, vh] = currentViewBox;

        const newWidthUnbounded = vw / scaleFactor;
        const newHeightUnbounded = vh / scaleFactor;

        const newWidth = Math.max(INITIAL_VIEWBOX_WIDTH / MAX_SCALE, Math.min(INITIAL_VIEWBOX_WIDTH / MIN_SCALE, newWidthUnbounded));
        const newHeight = Math.max(INITIAL_VIEWBOX_HEIGHT / MAX_SCALE, Math.min(INITIAL_VIEWBOX_HEIGHT / MIN_SCALE, newHeightUnbounded));

        if ((newWidthUnbounded > INITIAL_VIEWBOX_WIDTH / MIN_SCALE && newWidth === INITIAL_VIEWBOX_WIDTH / MIN_SCALE) ||
            (newWidthUnbounded < INITIAL_VIEWBOX_WIDTH / MAX_SCALE && newWidth === INITIAL_VIEWBOX_WIDTH / MAX_SCALE)) {
            if (scaleFactor > 1 && newWidth === INITIAL_VIEWBOX_WIDTH / MAX_SCALE) { /* Allow if zooming in and at max zoom */ }
            else if (scaleFactor < 1 && newWidth === INITIAL_VIEWBOX_WIDTH / MIN_SCALE) { /* Allow if zooming out and at min zoom */ }
            else {
                // return currentViewBox; // This condition might be too restrictive
            }
        }

        const mouseX = anchorX === undefined ? vx + vw / 2 : anchorX;
        const mouseY = anchorY === undefined ? vy + vh / 2 : anchorY;

        const newVx = mouseX - (mouseX - vx) * (newWidth / vw);
        const newVy = mouseY - (mouseY - vy) * (newHeight / vh);
        return [newVx, newVy, newWidth, newHeight];
    });
  }, []);


  useEffect(() => {
    if (!onZoomChange) return;
    const baseWidth = svgRef.current?.clientWidth || INITIAL_VIEWBOX_WIDTH;
    const zoomPercent = Math.round((baseWidth / viewBox[2]) * 100);
    onZoomChange(zoomPercent);
  }, [viewBox, onZoomChange]);

  useImperativeHandle(ref, () => ({
    zoomInCanvas: () => applyZoom(1.2),
    zoomOutCanvas: () => applyZoom(1 / 1.2),
    resetZoom: () => {
      setViewBox(current => {
        const baseWidth = svgRef.current?.clientWidth || INITIAL_VIEWBOX_WIDTH;
        const baseHeight = svgRef.current?.clientHeight || INITIAL_VIEWBOX_HEIGHT;
        const centerX = current[0] + current[2] / 2;
        const centerY = current[1] + current[3] / 2;
        return [
          centerX - baseWidth / 2,
          centerY - baseHeight / 2,
          baseWidth,
          baseHeight,
        ];
      });
    },
    fitView: (nodesToFit: NodeData[] = nodes) => {
        if (nodesToFit.length === 0) {
            setViewBox([
                -INITIAL_VIEWBOX_WIDTH / 2,
                -INITIAL_VIEWBOX_HEIGHT / 2,
                INITIAL_VIEWBOX_WIDTH,
                INITIAL_VIEWBOX_HEIGHT,
            ]);
            return;
        }

        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        nodesToFit.forEach(node => {
            const nodeW = node.width || NODE_WIDTH;
            const nodeH = node.height || NODE_HEIGHT;
            minX = Math.min(minX, node.x);
            minY = Math.min(minY, node.y);
            maxX = Math.max(maxX, node.x + nodeW);
            maxY = Math.max(maxY, node.y + nodeH);
        });

        const actualContentWidth = maxX - minX;
        const actualContentHeight = maxY - minY;

        const contentCenterX = minX + actualContentWidth / 2;
        const contentCenterY = minY + actualContentHeight / 2;

        const padding = 100;
        const targetViewWidth = actualContentWidth + 2 * padding;
        const targetViewHeight = actualContentHeight + 2 * padding;

        if (targetViewWidth <= 0 || targetViewHeight <= 0) {
             setViewBox([
                -INITIAL_VIEWBOX_WIDTH / 2,
                -INITIAL_VIEWBOX_HEIGHT / 2,
                INITIAL_VIEWBOX_WIDTH,
                INITIAL_VIEWBOX_HEIGHT,
            ]);
            return;
        }

        const canvasClientWidth = svgRef.current?.clientWidth || INITIAL_VIEWBOX_WIDTH;
        const canvasClientHeight = svgRef.current?.clientHeight || INITIAL_VIEWBOX_HEIGHT;

        const aspectRatioCanvas = canvasClientWidth / (canvasClientHeight || 1);
        const aspectRatioTarget = targetViewWidth / (targetViewHeight || 1);

        let finalVw: number;
        let finalVh: number;

        if (aspectRatioTarget > aspectRatioCanvas) {
            finalVw = targetViewWidth;
            finalVh = targetViewWidth / aspectRatioCanvas;
        } else {
            finalVh = targetViewHeight;
            finalVw = targetViewHeight * aspectRatioCanvas;
        }

        if (finalVw <=0) finalVw = INITIAL_VIEWBOX_WIDTH;
        if (finalVh <=0) finalVh = INITIAL_VIEWBOX_HEIGHT;


        const finalVx = contentCenterX - finalVw / 2;
        const finalVy = contentCenterY - finalVh / 2;

        setViewBox([finalVx, finalVy, finalVw, finalVh]);
    },
    focusNode: (nodeId: string) => {
      const target = nodes.find((n) => n.id === nodeId);
      if (!target) return;
      const centerX = target.x + (target.width || NODE_WIDTH) / 2;
      const centerY = target.y + (target.height || NODE_HEIGHT) / 2;
      setViewBox((current) => [
        centerX - current[2] / 2,
        centerY - current[3] / 2,
        current[2],
        current[3],
      ]);
    },
    panToPoint: (x: number, y: number) => {
      setViewBox((current) => [
        x - current[2] / 2,
        y - current[3] / 2,
        current[2],
        current[3],
      ]);
    },
  }), [applyZoom, nodes, NODE_WIDTH, NODE_HEIGHT, INITIAL_VIEWBOX_WIDTH, INITIAL_VIEWBOX_HEIGHT]);


  const handleWheel = useCallback((e: WheelEvent) => {
    e.preventDefault();
    const scaleFactor = 1 - e.deltaY * ZOOM_SENSITIVITY;
    const mousePos = getMousePositionInSVG(e);
    applyZoom(scaleFactor, mousePos.x, mousePos.y);
  }, [getMousePositionInSVG, applyZoom]);

  useEffect(() => {
    const svgElement = svgRef.current;
    if (svgElement) {
      const wheelHandler = (e: WheelEvent) => handleWheel(e);
      svgElement.addEventListener('wheel', wheelHandler, { passive: false });
      return () => {
        svgElement.removeEventListener('wheel', wheelHandler);
      };
    }
  }, [handleWheel]);


  const handleSvgMouseDown = useCallback((e: React.MouseEvent<SVGSVGElement>) => {
    const targetIsSvgBackground = e.target === svgRef.current || (e.target as SVGElement).classList.contains('svg-background-rect');

    if (targetIsSvgBackground && selectedEdgeId !== null) {
      setSelectedEdgeId(null);
      onInteractionEnd();
    }

    if ((e.button === 1 || (e.button === 0 && e.altKey)) && !resizingNodeInfo && targetIsSvgBackground) {
      e.preventDefault();
      setIsPanning(true);
      setLastMousePosition({ x: e.clientX, y: e.clientY });
      if (svgRef.current) svgRef.current.classList.add('grabbing');
    } else if (e.button === 0 && !e.shiftKey && targetIsSvgBackground) {
      const svgMousePos = getMousePositionInSVG(e);
      setSelectionRect({ clientStartX: e.clientX, clientStartY: e.clientY, startX: svgMousePos.x, startY: svgMousePos.y, currentX: svgMousePos.x, currentY: svgMousePos.y });
      if (selectedNodeIds.length > 0) {
        setSelectedNodeIds([]);
      }
    } else if (e.button === 0 && e.shiftKey && targetIsSvgBackground) {
      const svgMousePos = getMousePositionInSVG(e);
      setSelectionRect({ clientStartX: e.clientX, clientStartY: e.clientY, startX: svgMousePos.x, startY: svgMousePos.y, currentX: svgMousePos.x, currentY: svgMousePos.y });
    }

    if (connectingInfo && targetIsSvgBackground) {
      setConnectingInfo(null);
      onInteractionEnd();
    }
  }, [getMousePositionInSVG, resizingNodeInfo, connectingInfo, setSelectedNodeIds, setSelectedEdgeId, setConnectingInfo, selectedNodeIds, selectedEdgeId, onInteractionEnd]);

  const handleNodeMouseDown = useCallback((e: React.MouseEvent<SVGGElement>, nodeId: string) => {
    const targetNode = nodes.find(n => n.id === nodeId);
    if (!targetNode) {
        e.stopPropagation();
        return;
    }

    if (connectingInfo && connectingInfo.sourceId !== nodeId) {
      e.preventDefault();
      e.stopPropagation();
      const sourceNode = nodes.find(n => n.id === connectingInfo.sourceId);
      if (!sourceNode) {
        setConnectingInfo(null);
        return;
      }

      let targetHandle: 'top' | 'bottom' | 'left' | 'right' = 'left';
      const dx = (targetNode.x + (targetNode.width || NODE_WIDTH) / 2) - (sourceNode.x + (sourceNode.width || NODE_WIDTH) / 2);
      const dy = (targetNode.y + (targetNode.height || NODE_HEIGHT) / 2) - (sourceNode.y + (sourceNode.height || NODE_HEIGHT) / 2);

      if (Math.abs(dx) > Math.abs(dy)) {
        targetHandle = dx > 0 ? 'left' : 'right';
      } else {
        targetHandle = dy > 0 ? 'top' : 'bottom';
      }

      const newEdge: EdgeData = {
        id: generateEdgeId(),
        sourceId: connectingInfo.sourceId,
        targetId: nodeId,
        sourceHandle: connectingInfo.sourceHandle,
        targetHandle: targetHandle,
      };
      setEdges(prev => [...prev, newEdge]);
      setConnectingInfo(null);
      setSelectedNodeIds([nodeId]);
      setSelectedEdgeId(null);
      onInteractionEnd();
      return;
    }

    e.stopPropagation();
    const isSelected = selectedNodeIds.includes(nodeId);
    let newSelectedIds = [...selectedNodeIds];
    let selectionChanged = false;

    if (e.shiftKey) {
      newSelectedIds = isSelected ? newSelectedIds.filter(id => id !== nodeId) : [...newSelectedIds, nodeId];
      selectionChanged = JSON.stringify(newSelectedIds) !== JSON.stringify(selectedNodeIds);
    } else if (!isSelected) {
      newSelectedIds = [nodeId];
      selectionChanged = true;
    }
    // When clicking an already-selected node in a multi-selection without Shift, keep the
    // full selection so multi-node dragging works; handleNodeClick collapses on non-drag click.

    if (selectionChanged) {
      setSelectedNodeIds(newSelectedIds);
      if (selectedEdgeId !== null) setSelectedEdgeId(null);
    }

    const mousePos = getMousePositionInSVG(e);
    const nodesToDrag = nodes.filter(n => newSelectedIds.includes(n.id));

    if (nodesToDrag.length > 0 && e.button === 0 && !e.altKey) {
      dragStartClientPosRef.current = { x: e.clientX, y: e.clientY };
      didDragRef.current = false;
      setDraggingNodesInfo(
        nodesToDrag.map(n => ({
          nodeId: n.id,
          initialX: n.x,
          initialY: n.y,
          offsetX: n.x - mousePos.x,
          offsetY: n.y - mousePos.y,
        }))
      );
      if (svgRef.current) svgRef.current.classList.add('grabbing');
    }

  }, [nodes, selectedNodeIds, setSelectedNodeIds, getMousePositionInSVG, connectingInfo, setEdges, setConnectingInfo, selectedEdgeId, setSelectedEdgeId, onInteractionEnd, NODE_WIDTH, NODE_HEIGHT]);


  const handleMouseMove = useCallback((e: MouseEvent | React.MouseEvent) => {
    const currentMousePos = getMousePositionInSVG(e);

    if (isPanning && lastMousePosition) {
      const clientWidth = svgRef.current?.clientWidth || INITIAL_VIEWBOX_WIDTH;
      const clientHeight = svgRef.current?.clientHeight || INITIAL_VIEWBOX_HEIGHT;
      const dx = (e.clientX - lastMousePosition.x) * PAN_SENSITIVITY * (viewBox[2] / clientWidth);
      const dy = (e.clientY - lastMousePosition.y) * PAN_SENSITIVITY * (viewBox[3] / clientHeight);
      setViewBox([viewBox[0] - dx, viewBox[1] - dy, viewBox[2], viewBox[3]]);
      setLastMousePosition({ x: e.clientX, y: e.clientY });
    } else if (draggingNodesInfo) {
        if (dragStartClientPosRef.current) {
          const movedX = Math.abs(e.clientX - dragStartClientPosRef.current.x);
          const movedY = Math.abs(e.clientY - dragStartClientPosRef.current.y);
          if (movedX > 3 || movedY > 3) {
            didDragRef.current = true;
          }
        }
        setNodes(prevNodes =>
            prevNodes.map(n => {
              const dragInfo = draggingNodesInfo.find(info => info.nodeId === n.id);
              if (dragInfo) {
                const rawNewX = currentMousePos.x + dragInfo.offsetX;
                const rawNewY = currentMousePos.y + dragInfo.offsetY;

                const snappedX = Math.round(rawNewX / GRID_SIZE) * GRID_SIZE;
                const snappedY = Math.round(rawNewY / GRID_SIZE) * GRID_SIZE;

                return { ...n, x: snappedX, y: snappedY };
              }
              return n;
            })
        );
    } else if (resizingNodeInfo) {
        didResizeRef.current = true;
        const dx = currentMousePos.x - resizingNodeInfo.startX;
        const dy = currentMousePos.y - resizingNodeInfo.startY;
        setNodes(prevNodes =>
            prevNodes.map(n => {
                if (n.id === resizingNodeInfo.nodeId) {
                    const newWidth = Math.max(MIN_NODE_WIDTH, Math.round((resizingNodeInfo.initialWidth + dx) / GRID_SIZE) * GRID_SIZE);
                    const newHeight = Math.max(MIN_NODE_HEIGHT, Math.round((resizingNodeInfo.initialHeight + dy) / GRID_SIZE) * GRID_SIZE);
                    return { ...n, width: newWidth, height: newHeight };
                }
                return n;
            })
        );
        if (document.body.style.cursor !== 'nwse-resize') {
          document.body.style.cursor = 'nwse-resize';
        }
    } else if (selectionRect) {
        setSelectionRect(prev => prev ? { ...prev, currentX: currentMousePos.x, currentY: currentMousePos.y } : null);
    } else if (connectingInfo) {
        setConnectingInfo({ ...connectingInfo, mousePosition: currentMousePos });
    }
  }, [isPanning, lastMousePosition, viewBox, draggingNodesInfo, resizingNodeInfo, selectionRect, connectingInfo, getMousePositionInSVG, setNodes, setConnectingInfo, GRID_SIZE, MIN_NODE_WIDTH, MIN_NODE_HEIGHT, PAN_SENSITIVITY, INITIAL_VIEWBOX_WIDTH, INITIAL_VIEWBOX_HEIGHT]);

  const handleMouseUp = useCallback((e: React.MouseEvent | MouseEvent) => {
    let interactionOccurred = false;
    if (isPanning) {
      setIsPanning(false);
      if (svgRef.current) svgRef.current.classList.remove('grabbing');
    }
    if (draggingNodesInfo) {
      if (didDragRef.current) {
        setNodes(prevNodes =>
          prevNodes.map(n => {
            const dragInfo = draggingNodesInfo.find(info => info.nodeId === n.id);
            if (dragInfo) {
              const snappedX = Math.round(n.x / GRID_SIZE) * GRID_SIZE;
              const snappedY = Math.round(n.y / GRID_SIZE) * GRID_SIZE;
              return { ...n, x: snappedX, y: snappedY };
            }
            return n;
          })
        );
        interactionOccurred = true;
      }
      setDraggingNodesInfo(null);
      if (svgRef.current) svgRef.current.classList.remove('grabbing');
    }
    if (resizingNodeInfo) {
      if (didResizeRef.current) {
        setNodes(prevNodes =>
          prevNodes.map(n => {
            if (n.id === resizingNodeInfo.nodeId) {
              const snappedWidth = Math.max(MIN_NODE_WIDTH, Math.round((n.width || MIN_NODE_WIDTH) / GRID_SIZE) * GRID_SIZE);
              const snappedHeight = Math.max(MIN_NODE_HEIGHT, Math.round((n.height || MIN_NODE_HEIGHT) / GRID_SIZE) * GRID_SIZE);
              return { ...n, width: snappedWidth, height: snappedHeight };
            }
            return n;
          })
        );
        interactionOccurred = true;
      }
      setResizingNodeInfo(null);
      didResizeRef.current = false;
      document.body.style.cursor = 'default';
    }
    if (selectionRect) {
        const { startX, startY, currentX, currentY } = selectionRect;
        const minX = Math.min(startX, currentX);
        const maxX = Math.max(startX, currentX);
        const minY = Math.min(startY, currentY);
        const maxY = Math.max(startY, currentY);

        const newlySelectedInRect = nodes
            .filter(node => {
                const nodeCenterX = node.x + (node.width || NODE_WIDTH) / 2;
                const nodeCenterY = node.y + (node.height || NODE_HEIGHT) / 2;
                return nodeCenterX >= minX && nodeCenterX <= maxX && nodeCenterY >= minY && nodeCenterY <= maxY;
            })
            .map(node => node.id);

        const shiftPressed = (e as MouseEvent).shiftKey || (e as React.MouseEvent).shiftKey;
        let finalSelectedIds: string[];

        if (shiftPressed) {
            const currentSelectedSet = new Set(selectedNodeIds);
            newlySelectedInRect.forEach(id => currentSelectedSet.add(id));
            finalSelectedIds = Array.from(currentSelectedSet);
        } else {
            finalSelectedIds = newlySelectedInRect;
        }

        if (JSON.stringify(finalSelectedIds) !== JSON.stringify(selectedNodeIds)) {
            setSelectedNodeIds(finalSelectedIds);
            if (selectedEdgeId !== null) setSelectedEdgeId(null);
            interactionOccurred = true;
        }
        setSelectionRect(null);
    }

    if (interactionOccurred) {
        onInteractionEnd();
    }
  }, [isPanning, draggingNodesInfo, resizingNodeInfo, selectionRect, nodes, selectedNodeIds, setSelectedNodeIds, setNodes, onInteractionEnd, selectedEdgeId, setSelectedEdgeId, NODE_WIDTH, NODE_HEIGHT, GRID_SIZE, MIN_NODE_WIDTH, MIN_NODE_HEIGHT]);


  const handleNodeClick = useCallback((e: React.MouseEvent<SVGGElement>, nodeId: string) => {
    if (connectingInfo) {
        if (connectingInfo.sourceId === nodeId) {
            setConnectingInfo(null);
            onInteractionEnd();
        }
        return;
    }

    const dragThreshold = 3;
    const wasDrag = didDragRef.current || (
      dragStartClientPosRef.current &&
      (Math.abs(e.clientX - dragStartClientPosRef.current.x) > dragThreshold ||
        Math.abs(e.clientY - dragStartClientPosRef.current.y) > dragThreshold)
    );
    didDragRef.current = false;
    dragStartClientPosRef.current = null;

    if (wasDrag) {
      return;
    }

    e.stopPropagation();

    let newSelectedIds: string[];
    const isSelected = selectedNodeIds.includes(nodeId);
    let selectionChanged = false;

    if (!e.shiftKey) {
        if (!isSelected || selectedNodeIds.length > 1) {
            newSelectedIds = [nodeId];
            selectionChanged = true;
        } else {
            newSelectedIds = selectedNodeIds;
        }
    } else {
      newSelectedIds = isSelected ? selectedNodeIds.filter(id => id !== nodeId) : [...selectedNodeIds, nodeId];
      selectionChanged = JSON.stringify(newSelectedIds) !== JSON.stringify(selectedNodeIds);
    }

    if (selectionChanged) {
        setSelectedNodeIds(newSelectedIds);
        if (selectedEdgeId !== null) setSelectedEdgeId(null);
        onInteractionEnd();
    } else if (isSelected && selectedNodeIds.length === 1 && selectedEdgeId !== null) {
        setSelectedEdgeId(null);
        onInteractionEnd();
    }

  }, [connectingInfo, selectedNodeIds, setSelectedNodeIds, setConnectingInfo, setSelectedEdgeId, selectedEdgeId, onInteractionEnd]);

  const handleConnectStart = useCallback((nodeId: string, handle: 'top' | 'bottom' | 'left' | 'right', shiftKey: boolean) => {
    const node = nodes.find(n => n.id === nodeId);
    if (!node) return;

    const nodeWidth = node.width || NODE_WIDTH;
    const nodeHeight = node.height || NODE_HEIGHT;
    let startX = node.x, startY = node.y;

    switch(handle) {
        case 'top': startX += nodeWidth/2; break;
        case 'bottom': startX += nodeWidth/2; startY += nodeHeight; break;
        case 'left': startY += nodeHeight/2; break;
        case 'right': startX += nodeWidth; startY += nodeHeight/2; break;
    }
    setConnectingInfo({ sourceId: nodeId, sourceHandle: handle, mousePosition: { x: startX, y: startY }});

    let interactionHappened = false;

    if (selectedEdgeId !== null) {
        setSelectedEdgeId(null);
        interactionHappened = true;
    }

    if (!shiftKey) {
        if (!selectedNodeIds.includes(nodeId) || selectedNodeIds.length > 1) {
            setSelectedNodeIds([nodeId]);
            interactionHappened = true;
        }
    } else {
        if (!selectedNodeIds.includes(nodeId)) {
            setSelectedNodeIds(prev => [...prev, nodeId]);
            interactionHappened = true;
        }
    }

    if (interactionHappened) {
        onInteractionEnd();
    }
  }, [nodes, setConnectingInfo, selectedEdgeId, setSelectedEdgeId, selectedNodeIds, setSelectedNodeIds, onInteractionEnd, NODE_WIDTH, NODE_HEIGHT]);

  const handleNodeResizeStart = useCallback((e: React.MouseEvent<SVGRectElement>, nodeId: string) => {
    e.preventDefault();
    e.stopPropagation();
    const nodeToResize = nodes.find(n => n.id === nodeId);
    if (!nodeToResize) return;

    if (selectedNodeIds.length !== 1 || selectedNodeIds[0] !== nodeId) {
        setSelectedNodeIds([nodeId]);
        if (selectedEdgeId !== null) setSelectedEdgeId(null);
        onInteractionEnd();
    }

    const mousePos = getMousePositionInSVG(e);
    didResizeRef.current = false;
    setResizingNodeInfo({
      nodeId,
      initialWidth: nodeToResize.width || NODE_WIDTH,
      initialHeight: nodeToResize.height || NODE_HEIGHT,
      startX: mousePos.x,
      startY: mousePos.y,
      nodeStartX: nodeToResize.x,
      nodeStartY: nodeToResize.y,
    });
    document.body.style.cursor = 'nwse-resize';
  }, [nodes, getMousePositionInSVG, selectedNodeIds, setSelectedNodeIds, selectedEdgeId, setSelectedEdgeId, onInteractionEnd, NODE_WIDTH, NODE_HEIGHT]);

  const handleEdgeClick = useCallback((edgeId: string) => {
    let interactionHappened = false;
    if (selectedEdgeId !== edgeId) {
        setSelectedEdgeId(edgeId);
        interactionHappened = true;
    }
    if (selectedNodeIds.length > 0) {
        setSelectedNodeIds([]);
        interactionHappened = true;
    }
    if (interactionHappened) onInteractionEnd();
  }, [selectedEdgeId, setSelectedEdgeId, selectedNodeIds, setSelectedNodeIds, onInteractionEnd]);

  const handleEdgeContextMenu = useCallback((edgeId: string, clientX: number, clientY: number) => {
    if (selectedEdgeId !== edgeId) {
      setSelectedEdgeId(edgeId);
    }
    if (selectedNodeIds.length > 0) {
      setSelectedNodeIds([]);
    }
    if (onEdgeContextMenu) {
      onEdgeContextMenu(clientX, clientY, edgeId);
    }
    onInteractionEnd();
  }, [onEdgeContextMenu, onInteractionEnd, selectedEdgeId, selectedNodeIds, setSelectedEdgeId, setSelectedNodeIds]);


  useEffect(() => {
    const handleGlobalMouseMove = (e: MouseEvent) => handleMouseMove(e);
    const handleGlobalMouseUp = (e: MouseEvent) => handleMouseUp(e);

    if (isPanning || draggingNodesInfo || resizingNodeInfo || selectionRect || connectingInfo) {
      window.addEventListener('mousemove', handleGlobalMouseMove);
      window.addEventListener('mouseup', handleGlobalMouseUp);
    }

    return () => {
      window.removeEventListener('mousemove', handleGlobalMouseMove);
      window.removeEventListener('mouseup', handleGlobalMouseUp);
    };
  }, [isPanning, draggingNodesInfo, resizingNodeInfo, selectionRect, connectingInfo, handleMouseMove, handleMouseUp]);

  const handleCanvasDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const targetIsSvgBackground = e.target === svgRef.current || (e.target as SVGElement).classList.contains('svg-background-rect');
    if (targetIsSvgBackground && onCanvasDoubleClick) {
        const svgPoint = getMousePositionInSVG(e);
        onCanvasDoubleClick(svgPoint);
    }
  };

  const handleContextMenu = (e: React.MouseEvent<SVGSVGElement>) => {
    const targetIsSvgBackground = e.target === svgRef.current || (e.target as SVGElement).classList.contains('svg-background-rect');
    if (targetIsSvgBackground && onCanvasContextMenu) {
        e.preventDefault();
        const svgPoint = getMousePositionInSVG(e);
        onCanvasContextMenu(e.clientX, e.clientY, svgPoint.x, svgPoint.y);
    }
  };

  const renderTemporaryConnectingLine = () => {
    if (!connectingInfo) return null;
    const sourceNode = nodes.find(n => n.id === connectingInfo.sourceId);
    if (!sourceNode) return null;

    const nodeWidth = sourceNode.width || NODE_WIDTH;
    const nodeHeight = sourceNode.height || NODE_HEIGHT;
    let startX = sourceNode.x, startY = sourceNode.y;

    switch(connectingInfo.sourceHandle) {
        case 'top': startX += nodeWidth/2; break;
        case 'bottom': startX += nodeWidth/2; startY += nodeHeight; break;
        case 'left': startY += nodeHeight/2; break;
        case 'right': startX += nodeWidth; startY += nodeHeight/2; break;
    }

    return (
      <line
        x1={startX}
        y1={startY}
        x2={connectingInfo.mousePosition.x}
        y2={connectingInfo.mousePosition.y}
        className="stroke-dark-accent stroke-2"
        strokeDasharray="5,5"
      />
    );
  };

  const renderSelectionRect = () => {
    if (!selectionRect) return null;
    const x = Math.min(selectionRect.startX, selectionRect.currentX);
    const y = Math.min(selectionRect.startY, selectionRect.currentY);
    const width = Math.abs(selectionRect.startX - selectionRect.currentX);
    const height = Math.abs(selectionRect.startY - selectionRect.currentY);
    return (
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        className="fill-dark-accent/10 stroke-dark-accent/50 stroke-1"
      />
    );
  };

  const vbX = viewBox[0];
  const vbY = viewBox[1];
  const vbWidth = viewBox[2];
  const vbHeight = viewBox[3];

  const BORDER_BUFFER_FACTOR = 1;
  const gridRectX = vbX - vbWidth * BORDER_BUFFER_FACTOR;
  const gridRectY = vbY - vbHeight * BORDER_BUFFER_FACTOR;
  const gridRectWidth = vbWidth * (1 + 2 * BORDER_BUFFER_FACTOR);
  const gridRectHeight = vbHeight * (1 + 2 * BORDER_BUFFER_FACTOR);


  const groupFrames = useMemo(() => {
    return groups
      .map((group) => {
        const frame = computeGroupFrame(group, nodes);
        return frame ? { group, frame } : null;
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  }, [groups, nodes]);

  const { hiddenNodeIds, collapsedAnchorByNodeId, collapsedGroupIdByNodeId } = useMemo(() => {
    const hidden = new Set<string>();
    const anchorMap = new Map<string, NodeData>();
    const groupMap = new Map<string, string>();
    for (const { group, frame } of groupFrames) {
      if (!group.collapsed) continue;
      const virtualNode: NodeData = {
        id: `group:${group.id}`,
        title: group.title,
        description: '',
        status: frame.doneCount === frame.memberNodes.length && frame.memberNodes.length > 0 ? NodeStatus.Done : NodeStatus.InProgress,
        x: frame.x,
        y: frame.y,
        width: frame.width,
        height: frame.height,
      };
      for (const member of frame.memberNodes) {
        hidden.add(member.id);
        anchorMap.set(member.id, virtualNode);
        groupMap.set(member.id, group.id);
      }
    }
    return {
      hiddenNodeIds: hidden,
      collapsedAnchorByNodeId: anchorMap,
      collapsedGroupIdByNodeId: groupMap,
    };
  }, [groupFrames]);

  const focusLineage = useMemo(() => {
    if (!focusPathMode || selectedNodeIds.length === 0) return null;
    return computeFocusLineage(selectedNodeIds, edges);
  }, [focusPathMode, selectedNodeIds, edges]);

  const handleMinimapPan = useCallback((worldX: number, worldY: number) => {
    setViewBox((current) => [
      worldX - current[2] / 2,
      worldY - current[3] / 2,
      current[2],
      current[3],
    ]);
  }, []);

  return (
    <div className="relative w-full h-full">
    <svg
      ref={svgRef}
      width="100%"
      height="100%"
      viewBox={`${vbX} ${vbY} ${vbWidth} ${vbHeight}`}
      onMouseDown={handleSvgMouseDown}
      onMouseUp={handleMouseUp}
      onMouseMove={(e) => !isPanning && !draggingNodesInfo && !resizingNodeInfo && !selectionRect && !connectingInfo ? null : handleMouseMove(e)}
      onDoubleClick={handleCanvasDoubleClick}
      onContextMenu={handleContextMenu}
      className={`cursor-auto ${isPanning || draggingNodesInfo ? 'grabbing' : 'grab'} bg-dark-surface`}
      style={{ userSelect: 'none' }}
      aria-label="Node planning canvas"
    >
      <defs>
        <marker
          id="arrowhead"
          viewBox="0 0 10 8"
          refX="8.5"
          refY="4"
          markerUnits="userSpaceOnUse"
          markerWidth="9"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 0 0.8 L 9 4 L 0 7.2 z" fill={COLORS.edgeArrow} />
        </marker>
        <marker
          id="arrowhead-selected"
          viewBox="0 0 10 8"
          refX="8.5"
          refY="4"
          markerUnits="userSpaceOnUse"
          markerWidth="9"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 0 0.8 L 9 4 L 0 7.2 z" fill={COLORS.edgeSelected} />
        </marker>
        <radialGradient id="canvasRadialGlow" cx="50%" cy="42%" r="65%">
          <stop offset="0%" stopColor="#161B29" stopOpacity="0.6" />
          <stop offset="100%" stopColor="#0B0C0F" stopOpacity="0" />
        </radialGradient>
        {showGrid && (
          <pattern id="dotGrid" width={24} height={24} patternUnits="userSpaceOnUse">
            <circle cx="1.5" cy="1.5" r="1.15" fill={COLORS.dotGrid} />
          </pattern>
        )}
      </defs>

      <rect
        x={gridRectX}
        y={gridRectY}
        width={gridRectWidth}
        height={gridRectHeight}
        fill={COLORS.canvas}
        className="svg-background-rect"
      />
      <rect
        x={vbX}
        y={vbY}
        width={vbWidth}
        height={vbHeight}
        fill="url(#canvasRadialGlow)"
        className="svg-background-rect pointer-events-none"
      />
      {showGrid && (
        <rect
          x={gridRectX}
          y={gridRectY}
          width={gridRectWidth}
          height={gridRectHeight}
          fill="url(#dotGrid)"
          className="svg-background-rect pointer-events-none"
        />
      )}


      {/* Collapsible Epic / Wave Group Frames (behind edges & nodes) */}
      {groupFrames.map(({ group, frame }) => {
        const accentColor = group.color || '#3B82F6';
        const total = frame.memberNodes.length;
        const pct = total > 0 ? Math.round((frame.doneCount / total) * 100) : 0;

        if (group.collapsed) {
          return (
            <g key={group.id} transform={`translate(${frame.x}, ${frame.y})`}>
              <rect
                width={frame.width}
                height={frame.height}
                rx={12}
                fill="#141722"
                stroke={accentColor}
                strokeOpacity={0.55}
                strokeWidth={1.5}
                style={{ filter: 'drop-shadow(0 10px 24px rgba(0,0,0,0.5))' }}
              />
              <rect
                x={1}
                y={12}
                width={4}
                height={Math.max(20, frame.height - 24)}
                rx={2}
                fill={accentColor}
              />
              <foreignObject x={0} y={0} width={frame.width} height={frame.height}>
                <div className="h-full px-3.5 py-2 flex flex-col justify-between select-none">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px] font-semibold text-[#F3F4F6] truncate">
                      {group.title}
                    </span>
                    <button
                      type="button"
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleGroupCollapse?.(group.id);
                      }}
                      className="px-1.5 py-0.5 rounded font-mono text-[9.5px] font-medium bg-white/[0.08] hover:bg-white/[0.15] text-[#E5E7EB] border border-white/[0.1] flex-shrink-0"
                    >
                      + Expand
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex-1 h-1 rounded-full bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${pct}%`, backgroundColor: accentColor }}
                      />
                    </div>
                    <span className="font-mono text-[9.5px] text-[#9CA3B2] flex-shrink-0">
                      {total} nodes · {frame.doneCount}/{total}
                    </span>
                  </div>
                </div>
              </foreignObject>
            </g>
          );
        }

        return (
          <g key={group.id} transform={`translate(${frame.x}, ${frame.y})`}>
            <rect
              width={frame.width}
              height={frame.height}
              rx={16}
              fill={accentColor}
              fillOpacity={0.045}
              stroke={accentColor}
              strokeOpacity={0.32}
              strokeWidth={1.25}
              strokeDasharray="6 4"
              className="pointer-events-none"
            />
            <foreignObject x={12} y={8} width={Math.max(160, frame.width - 24)} height={28}>
              <div className="flex items-center justify-between gap-2 select-none">
                <div className="inline-flex items-center gap-2 px-2 py-0.5 rounded-md bg-[#111319]/92 border border-white/[0.08]">
                  <span
                    className="w-2 h-2 rounded-full flex-shrink-0"
                    style={{ backgroundColor: accentColor }}
                  />
                  <span className="text-[11px] font-semibold text-[#E5E7EB] truncate max-w-[240px]">
                    {group.title}
                  </span>
                  <span className="font-mono text-[9.5px] text-[#8E96A8]">
                    {frame.doneCount}/{total}
                  </span>
                </div>
                {onToggleGroupCollapse && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleGroupCollapse(group.id);
                    }}
                    className="w-5 h-5 rounded-md bg-[#111319]/92 hover:bg-white/[0.12] border border-white/[0.1] text-[#9CA3B2] hover:text-white flex items-center justify-center font-mono text-[12px] leading-none"
                    title={`Collapse ${group.title}`}
                    aria-label={`Collapse ${group.title}`}
                  >
                    −
                  </button>
                )}
              </div>
            </foreignObject>
          </g>
        );
      })}

      {edges.map(edge => {
        const srcGroupId = collapsedGroupIdByNodeId.get(edge.sourceId);
        const tgtGroupId = collapsedGroupIdByNodeId.get(edge.targetId);
        if (srcGroupId && srcGroupId === tgtGroupId) return null;

        const sourceNode = collapsedAnchorByNodeId.get(edge.sourceId) || nodes.find(n => n.id === edge.sourceId);
        const targetNode = collapsedAnchorByNodeId.get(edge.targetId) || nodes.find(n => n.id === edge.targetId);
        if (!sourceNode || !targetNode) return null;

        const isEdgeHighlighted = Boolean(focusLineage?.edgeIds.has(edge.id));
        const isEdgeDimmed = Boolean(focusLineage && !isEdgeHighlighted);

        return (
            <EdgeItem
                key={edge.id}
                id={edge.id}
                sourceNode={sourceNode}
                targetNode={targetNode}
                sourceHandlePosition={edge.sourceHandle}
                targetHandlePosition={edge.targetHandle}
                isSelected={edge.id === selectedEdgeId}
                isDimmed={isEdgeDimmed}
                isHighlighted={isEdgeHighlighted}
                onEdgeClick={handleEdgeClick}
                onEdgeContextMenu={handleEdgeContextMenu}
            />
        );
      })}

      {nodes
        .filter((node) => !hiddenNodeIds.has(node.id))
        .map(node => (
        <NodeItem
          key={node.id}
          node={node}
          isSelected={selectedNodeIds.includes(node.id)}
          isConnecting={!!connectingInfo}
          isDimmed={Boolean(focusLineage && !focusLineage.nodeIds.has(node.id))}
          onNodeMouseDown={handleNodeMouseDown}
          onNodeClick={handleNodeClick}
          onConnectStart={handleConnectStart}
          onNodeResizeStart={handleNodeResizeStart}
        />
      ))}
      {renderTemporaryConnectingLine()}
      {renderSelectionRect()}
    </svg>
    {showMinimap && nodes.length > 0 && (
      <CanvasMinimap
        nodes={nodes}
        groups={groups}
        viewBox={viewBox}
        selectedNodeIds={selectedNodeIds}
        onPanTo={handleMinimapPan}
      />
    )}
    </div>
  );
});

export default NodePlannerCanvas;
