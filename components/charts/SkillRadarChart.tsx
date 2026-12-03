'use client';

import React from 'react';
import {
  ResponsiveContainer,
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  Radar,
} from 'recharts';

export interface SkillRadarItem {
  subject: string;
  A: number;
  fullMark: number;
}

interface SkillRadarChartProps {
  data: SkillRadarItem[];
  userName?: string;
}



export const SkillRadarChart: React.FC<SkillRadarChartProps> = ({
  data,
  userName = 'You',
}) => { 
  // Set outradius breakpoint for responsive design
  const containerRef = React.useRef<HTMLDivElement>(null);
const [outerRadius, setOuterRadius] = React.useState("50%");

React.useEffect(() => {
  if (!containerRef.current) return;

  const observer = new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width;

    if (width >= 1024) {
      setOuterRadius("70%");
    } else if (width >= 768) {
      setOuterRadius("60%");
    } else {
      setOuterRadius("50%");
    }
  });

  observer.observe(containerRef.current);

  return () => observer.disconnect();
}, []);
  return (
    <div ref={containerRef} className="w-full h-full min-w-0 min-h-0 outline-none focus:outline-none [&_*]:outline-none [&_*]:focus:outline-none [&_svg]:outline-none select-none">
      <ResponsiveContainer width="100%" height="100%" style={{ outline: 'none' }}>
        <RadarChart cx="50%" cy="50%" outerRadius={outerRadius} data={data} style={{ outline: 'none' }}>
          <PolarGrid stroke="var(--border-medium)" />
          <PolarAngleAxis
            dataKey="subject"
            stroke="var(--text-secondary)"
            fontSize={10}
            tick={{ fill: 'var(--text-secondary)', fontSize: 11 }}
          />
          <PolarRadiusAxis angle={30} domain={[0, 100]} stroke="var(--border-subtle)" />
          <Radar
            name={userName}
            dataKey="A"
            stroke="#6366f1"
            fill="#6366f1"
            fillOpacity={0.25}
          />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  );
};

export default SkillRadarChart;
