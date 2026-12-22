//! Exact cosine neighbours in the selected memory's stored embedding space.

use rusqlite::{OptionalExtension, params};

use crate::core::db::{DbError, ReadOnlyStore};
use crate::core::model::make_single_line_preview;

pub(crate) struct Neighbors {
    pub model: String,
    pub dimensions: i64,
    pub hits: Vec<Neighbor>,
}

pub(crate) struct Neighbor {
    pub id: String,
    pub preview: String,
    pub score: f64,
}

fn floats(blob: &[u8]) -> impl Iterator<Item = f64> + '_ {
    blob.as_chunks::<4>()
        .0
        .iter()
        .map(|b| f32::from_le_bytes(*b) as f64)
}

impl ReadOnlyStore {
    /// Scan matching vectors off the UI thread, retaining only the five best live peers.
    pub(crate) fn similar_memories(
        &self,
        id: &str,
        now: i64,
    ) -> Result<Option<Neighbors>, DbError> {
        if !self.schema().has_table("embeddings")
            || ![
                "namespace",
                "quarantined",
                "valid_to",
                "expires_at",
                "valid_from",
            ]
            .iter()
            .all(|col| self.schema().has_col("nodes", col))
        {
            return Ok(None);
        }
        let err = |e| DbError::from_sqlite(&e, false);
        let Some((model, dimensions, blob, namespace)) = self
            .conn()
            .query_row(
                "SELECT e.model,e.dimensions,e.vector,n.namespace FROM embeddings e
             JOIN nodes n ON n.id=e.node_id WHERE e.node_id=? AND n.quarantined=0
             AND e.dimensions>0 AND length(e.vector)=4*e.dimensions AND typeof(e.vector)='blob'",
                [id],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, i64>(1)?,
                        r.get::<_, Vec<u8>>(2)?,
                        r.get::<_, String>(3)?,
                    ))
                },
            )
            .optional()
            .map_err(err)?
        else {
            return Ok(None);
        };
        let query: Vec<_> = floats(&blob).collect();
        let norm = query.iter().map(|x| x * x).sum::<f64>().sqrt();
        if !norm.is_finite() || norm == 0.0 {
            return Ok(None);
        }
        let mut stmt = self
            .conn()
            .prepare_cached(
                "SELECT e.node_id,e.vector,substr(coalesce(nullif(n.summary,''),n.content),1,100)
             FROM embeddings e JOIN nodes n ON n.id=e.node_id
             WHERE e.dimensions=?1 AND e.model=?2 AND e.node_id<>?3 AND n.namespace=?4
             AND n.quarantined=0 AND (n.valid_to IS NULL OR n.valid_to>?5)
             AND (n.expires_at IS NULL OR n.expires_at>?5)
             AND (n.valid_from IS NULL OR n.valid_from<=?5)",
            )
            .map_err(err)?;
        let mut rows = stmt
            .query(params![dimensions, model, id, namespace, now])
            .map_err(err)?;
        let mut hits: Vec<Neighbor> = Vec::new();
        while let Some(row) = rows.next().map_err(err)? {
            let Ok(bytes) = row.get_ref(1).map_err(err)?.as_blob() else {
                continue;
            };
            if bytes.len() != blob.len() {
                continue;
            }
            let (mut dot, mut squares) = (0., 0.);
            for (a, b) in query.iter().zip(floats(bytes)) {
                dot += a * b;
                squares += b * b;
            }
            let score = dot / (norm * squares.sqrt());
            if !score.is_finite() {
                continue;
            }
            let peer = row.get_ref(0).map_err(err)?.as_str().unwrap_or_default();
            let at = hits
                .partition_point(|h| h.score > score || (h.score == score && h.id.as_str() < peer));
            if at < 5 {
                hits.insert(
                    at,
                    Neighbor {
                        id: peer.to_owned(),
                        preview: make_single_line_preview(
                            &row.get::<_, String>(2).map_err(err)?,
                            80,
                        ),
                        score,
                    },
                );
                hits.truncate(5);
            }
        }
        Ok(Some(Neighbors {
            model,
            dimensions,
            hits,
        }))
    }
}
