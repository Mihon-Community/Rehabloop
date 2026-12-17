import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  Vector3,
} from 'three';
import { kneeArcSweep, type MovementDirection } from './angleMapping';

const SEGMENTS = 40;

/** Joint positions in the rig's own coordinate space, measured from the asset. */
export interface RigJoints {
  hip: Vector3;
  knee: Vector3;
  ankleRest: Vector3;
}

/**
 * A wedge and outline at the knee spanning the interior angle, drawn from the
 * rotation the lower leg is ACTUALLY at, so it can never disagree with the
 * limb. It is a reading aid over a value already recorded: the label prints
 * the recorded frame's angle, and nothing is drawn when the frame has none.
 */
export function KneeArc({
  joints,
  lowerLeg,
  color,
  label,
  hidden,
  direction = 'unknown',
}: {
  joints: RigJoints;
  lowerLeg: Group;
  color: string;
  /** Recorded angle for the label; null when this frame has no measurement. */
  label: number | null;
  hidden: boolean;
  /** Observed direction of the recorded movement; drives the arrowhead only. */
  direction?: MovementDirection;
}) {
  const invalidate = useThree((state) => state.invalidate);
  const labelRef = useRef<Group>(null);

  const { thighAngle, shinRestAngle, radius } = useMemo(() => {
    const thigh = joints.hip.clone().sub(joints.knee);
    const shin = joints.ankleRest.clone().sub(joints.knee);
    return {
      thighAngle: Math.atan2(thigh.y, thigh.x),
      shinRestAngle: Math.atan2(shin.y, shin.x),
      // A third of the shorter segment keeps the wedge clear of both ends.
      radius: Math.min(thigh.length(), shin.length()) * 0.34,
    };
  }, [joints]);

  const objects = useMemo(() => {
    // Fan: vertex 0 is the knee, then SEGMENTS + 1 points along the arc.
    const fan = new BufferGeometry();
    fan.setAttribute(
      'position',
      new Float32BufferAttribute(new Float32Array((SEGMENTS + 2) * 3), 3),
    );
    const index: number[] = [];
    for (let i = 1; i <= SEGMENTS; i += 1) index.push(0, i, i + 1);
    fan.setIndex(index);
    const outline = new BufferGeometry();
    outline.setAttribute(
      'position',
      new Float32BufferAttribute(new Float32Array((SEGMENTS + 1) * 3), 3),
    );
    const fanMaterial = new MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.3,
      side: DoubleSide,
      depthWrite: false,
    });
    const lineMaterial = new LineBasicMaterial({ color, transparent: true, opacity: 0.95 });
    // Arrowhead: a flat triangle at the shin end of the arc, updated per frame.
    const head = new BufferGeometry();
    head.setAttribute('position', new Float32BufferAttribute(new Float32Array(9), 3));
    head.setIndex([0, 1, 2]);
    const headMaterial = new MeshBasicMaterial({ color, side: DoubleSide, depthWrite: false });
    const arrow = new Mesh(head, headMaterial);
    arrow.renderOrder = 4;
    arrow.frustumCulled = false;
    const mesh = new Mesh(fan, fanMaterial);
    const line = new Line(outline, lineMaterial);
    mesh.renderOrder = 2;
    line.renderOrder = 3;
    mesh.frustumCulled = false;
    line.frustumCulled = false;
    return { mesh, line, arrow, head, headMaterial, fan, outline, fanMaterial, lineMaterial };
  }, [color]);

  useEffect(
    () => () => {
      objects.fan.dispose();
      objects.outline.dispose();
      objects.head.dispose();
      objects.headMaterial.dispose();
      objects.fanMaterial.dispose();
      objects.lineMaterial.dispose();
    },
    [objects],
  );

  useFrame(() => {
    const visible = !hidden && lowerLeg.visible;
    objects.mesh.visible = visible;
    objects.line.visible = visible;
    if (labelRef.current) labelRef.current.visible = visible;
    const arrowing = visible && (direction === 'extending' || direction === 'flexing');
    objects.arrow.visible = arrowing;
    if (!visible) return;
    const { start, delta } = kneeArcSweep(thighAngle, shinRestAngle, lowerLeg.rotation.z);
    const fanPos = objects.fan.getAttribute('position');
    const linePos = objects.outline.getAttribute('position');
    // Nudged towards the camera so the wedge sits over the limb, not inside it.
    const z = joints.knee.z + 0.06;
    fanPos.setXYZ(0, joints.knee.x, joints.knee.y, z);
    for (let i = 0; i <= SEGMENTS; i += 1) {
      const a = start + (delta * i) / SEGMENTS;
      const x = joints.knee.x + Math.cos(a) * radius;
      const y = joints.knee.y + Math.sin(a) * radius;
      fanPos.setXYZ(i + 1, x, y, z);
      linePos.setXYZ(i, x, y, z);
    }
    if (arrowing) {
      // Tangent of the arc at the shin end. Extending grows the interior angle,
      // so the end moves along sign(delta); flexing moves it the other way.
      const end = start + delta;
      const along = (direction === 'extending' ? 1 : -1) * Math.sign(delta || 1);
      const tx = -Math.sin(end) * along;
      const ty = Math.cos(end) * along;
      const nx = Math.cos(end);
      const ny = Math.sin(end);
      const cx = joints.knee.x + nx * radius;
      const cy = joints.knee.y + ny * radius;
      const size = radius * 0.28;
      const headPos = objects.head.getAttribute('position');
      headPos.setXYZ(0, cx + tx * size * 1.4, cy + ty * size * 1.4, z);
      headPos.setXYZ(1, cx + nx * size * 0.7, cy + ny * size * 0.7, z);
      headPos.setXYZ(2, cx - nx * size * 0.7, cy - ny * size * 0.7, z);
      headPos.needsUpdate = true;
    }
    fanPos.needsUpdate = true;
    linePos.needsUpdate = true;
    if (labelRef.current) {
      const mid = start + delta / 2;
      labelRef.current.position.set(
        joints.knee.x + Math.cos(mid) * radius * 1.7,
        joints.knee.y + Math.sin(mid) * radius * 1.7,
        z,
      );
    }
  });

  useEffect(() => {
    invalidate();
  }, [invalidate, label, hidden, direction]);

  return (
    <>
      <primitive object={objects.mesh} />
      <primitive object={objects.line} />
      <primitive object={objects.arrow} />
      <group ref={labelRef}>
        {label === null ? null : (
          /* Presentational: the same value is printed as text beside the view. */
          <Html center zIndexRange={[5, 0]} style={{ pointerEvents: 'none' }}>
            <span className="replay-arc-label" aria-hidden="true">
              {Math.round(label)}°
            </span>
          </Html>
        )}
      </group>
    </>
  );
}
