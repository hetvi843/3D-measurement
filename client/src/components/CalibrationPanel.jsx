// ASC 3D Takeoff — scale calibration panel (measure sidebar).
//
// Styling notes, because they were the visible problem:
//   • No border of its own. The sidebar owns the separators (`divide-y`), so panels that each
//     brought their own top/bottom rule produced doubled and missing lines down the column.
//   • Headings are `text-sm` here and in every sibling panel. They were previously a mix of
//     base (16px) and small (14px), which made the column read as four unrelated widgets.
//   • The "How to calibrate" instructions only appear while UNCALIBRATED. They are a 90px block
//     in a 320px column, and once the scale is set they are just noise pushing the summary and
//     the measurement list below the fold.

import React from 'react';
import { CheckCircle, AlertCircle, Ruler } from 'lucide-react';
import { formatLength } from '../utils/units';

const CalibrationPanel = ({ calibrationData, onCalibrate }) => {
  const calibrated = Boolean(calibrationData);

  return (
    <div className="p-4">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-foreground">
        <Ruler className="h-4 w-4 shrink-0" />
        Scale Calibration
      </h3>

      {calibrated ? (
        <div className="space-y-2">
          <div className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50 p-2 text-sm dark:border-emerald-900/50 dark:bg-emerald-950/30">
            <CheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div className="min-w-0">
              <div className="font-medium text-emerald-800 dark:text-emerald-300">Calibrated</div>
              <div className="mt-1 text-xs text-muted-foreground">Reference length</div>
              <div className="truncate text-base font-semibold text-foreground">
                {formatLength(calibrationData.realWorldMM, calibrationData.unit)}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onCalibrate}
            className="w-full rounded-md border border-border bg-background px-3 py-1.5 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground"
          >
            Re-calibrate
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-sm dark:border-amber-900/50 dark:bg-amber-950/30">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="min-w-0">
              <div className="font-medium text-amber-800 dark:text-amber-300">Not calibrated</div>
              <div className="mt-1 text-xs text-muted-foreground">
                Areas cannot be measured until the scale is set.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onCalibrate}
            className="w-full rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Start calibration
          </button>

          <div className="rounded-md bg-muted p-3 text-xs text-muted-foreground">
            <p className="mb-1 font-medium text-foreground">How to calibrate</p>
            <ol className="list-inside list-decimal space-y-1">
              <li>Click “Start calibration”.</li>
              <li>Click two points on a known dimension.</li>
              <li>Enter its real-world length and unit.</li>
            </ol>
          </div>
        </div>
      )}
    </div>
  );
};

export default CalibrationPanel;
