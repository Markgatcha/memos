use std::sync::Arc;

use super::{ComputedLayout, GraphViewport};

pub(super) type FloorGrid = Arc<Vec<[(f32, f32); 2]>>;

pub(super) fn date(ms: i64) -> String {
    if ms <= 0 {
        return "Unknown date".into();
    }
    time::OffsetDateTime::from_unix_timestamp(ms / 1000)
        .map(|instant| instant.date().to_string())
        .unwrap_or_else(|_| "Unknown date".into())
}

/// Preserve layout indices: links, focus and keyboard navigation use them.
/// Only the paint order changes when the camera rotates.
pub(super) struct Atlas {
    pub flat: Arc<ComputedLayout>,
    pub viewport: GraphViewport,
    pub order: Arc<Vec<usize>>,
    pub yaw: f32,
    pub pitch: f32,
    pub grid: FloorGrid,
    pub legend: String,
    points: Vec<[f32; 3]>,
    depth: Vec<f32>,
    extent: f32,
}

impl Atlas {
    pub fn new(flat: Arc<ComputedLayout>, viewport: GraphViewport) -> Self {
        let times = flat
            .nodes
            .iter()
            .filter(|n| n.data.memory_id.is_some())
            .map(|n| n.data.created_at)
            .filter(|&t| t > 0);
        let oldest = times.clone().min().unwrap_or(0);
        let span = times.max().unwrap_or(0) - oldest;
        let extent = (flat.max_x - flat.min_x)
            .max(flat.max_y - flat.min_y)
            .max(140.);
        let cx = (flat.max_x + flat.min_x) * 0.5;
        let cy = (flat.max_y + flat.min_y) * 0.5;
        let points = flat
            .nodes
            .iter()
            .map(|node| {
                let t = node.data.created_at;
                let z = if span > 0 && t > 0 && node.data.memory_id.is_some() {
                    0.6 * ((t - oldest) as f32 / span as f32 - 0.5)
                } else {
                    0.
                };
                [(node.x - cx) / extent, (node.y - cy) / extent, z]
            })
            .collect();
        Self {
            viewport,
            points,
            extent,
            legend: if span > 0 {
                format!("{} to {}", date(oldest), date(oldest + span))
            } else {
                "No date range".into()
            },
            order: Arc::new((0..flat.nodes.len()).collect()),
            grid: Arc::default(),
            depth: vec![0.; flat.nodes.len()],
            flat,
            yaw: 0.,
            pitch: 0.,
        }
    }

    pub fn frame(&self) -> ComputedLayout {
        let mut frame = (*self.flat).clone();
        frame.edges.retain(|e| !e.layout_only);
        frame.timeline_ticks.clear();
        frame
    }

    pub fn project(&mut self, frame: &mut ComputedLayout, yaw: f32, pitch: f32) {
        self.yaw = yaw.rem_euclid(std::f32::consts::TAU);
        self.pitch = pitch.clamp(-1.35, 1.35);
        let (sy, cy) = self.yaw.sin_cos();
        let (sp, cp) = self.pitch.sin_cos();
        let extent = self.extent;
        // The normalized scene fits inside a unit sphere; the eye is 1.9 units away.
        let project = |[x, y, z]: [f32; 3]| {
            let side = x * cy + z * sy;
            let forward = z * cy - x * sy;
            let depth = forward * cp + y * sp;
            let scale = 1.9 / (1.9 - depth).max(0.2);
            (
                side * extent * scale,
                (y * cp - forward * sp) * extent * scale,
                depth,
                scale,
            )
        };
        frame.min_x = 0.;
        frame.max_x = 0.;
        frame.min_y = 0.;
        frame.max_y = 0.;
        for (ix, node) in frame.nodes.iter_mut().enumerate() {
            let (x, y, depth, scale) = project(self.points[ix]);
            self.depth[ix] = depth;
            node.x = x;
            node.y = y;
            let size = if self.points.len() <= 100 { 1.55 } else { 1. };
            node.radius = self.flat.nodes[ix].radius * scale * size;
            frame.min_x = frame.min_x.min(x - node.radius);
            frame.max_x = frame.max_x.max(x + node.radius);
            frame.min_y = frame.min_y.min(y - node.radius);
            frame.max_y = frame.max_y.max(y + node.radius);
        }
        Arc::make_mut(&mut self.order).sort_unstable_by(|&a, &b| {
            self.depth[a]
                .total_cmp(&self.depth[b])
                .then_with(|| frame.nodes[a].data.key.cmp(&frame.nodes[b].data.key))
        });
        for label in &mut frame.group_labels {
            let mut sum = (0., 0., 0usize);
            for n in &frame.nodes {
                if n.data.group == label.text {
                    sum.0 += n.x;
                    sum.1 += n.y;
                    sum.2 += 1;
                }
            }
            if sum.2 != 0 {
                label.x = sum.0 / sum.2 as f32;
                label.y = sum.1 / sum.2 as f32;
            }
        }
        let grid = Arc::make_mut(&mut self.grid);
        grid.clear();
        let floor = |x, z| {
            let (u, v, _, _) = project([x, 0.43, z]);
            (u, v)
        };
        for i in -5..=5 {
            let t = i as f32 / 10.;
            grid.push([floor(t, -0.3), floor(t, 0.3)]);
            grid.push([floor(-0.5, t * 0.6), floor(0.5, t * 0.6)]);
        }
    }
}
