HTMLWidgets.widget({
  name: "taijitree_webgl",
  type: "output",
  factory: function(el, width, height) {
    var view = null;
    return {
      renderValue: function(x) {
        if (view) view.destroy();
        if (x.figure) {
          view = window.TaijitreeWebGL.mountFigure(el, x.figure, {
            onSelect: function(node) {
              if (window.Shiny && el.id) Shiny.setInputValue(el.id + "_selected", node);
            }
          });
          return;
        }
        view = window.TaijitreeWebGL[x.gui ? "mountGui" : "mount"](el, x.tree, {
          panel: x.panel,
          layout: x.layout,
          code: x.code,
          onConfig: function(cfg) {
            if (window.Shiny && el.id) Shiny.setInputValue(el.id + "_config", cfg);
          },
          collapseNodes: [].concat(x.collapse_nodes || []),
          collapseShape: x.collapse_shape,
          collapseIsosceles: x.collapse_isosceles,
          ladderize: x.ladderize,
          right: x.right,
          localStyles: x.local_styles || null,
          openAngle: x.open_angle,
          lineWidth: x.linewidth,
          treeExpr: x.tree_expr,
          colorExpr: x.color_expr,
          dataExpr: x.data_expr,
          branchLine: x.branch_line || null,
          theme: x.theme || null,
          font: x.font || null,
          orientation: x.orientation || null,
          figurePanel: x.figure_panel || null,
          layers: x.layers || null,
          annotations: x.annotations || [],
          styles: x.styles || null,
          meta: x.meta || null,
          branchSpec: x.branch_spec || null,
          legend: x.legend || null,
          extraData: x.extra_data || null,
          branchLength: x.branch_length || null,
          collapseStyle: x.collapse_style || null,
          onSelect: function(node) {
            if (window.Shiny && el.id) Shiny.setInputValue(el.id + "_selected", node);
          }
        });
      },
      resize: function() {
        if (view) view.resize();
      }
    };
  }
});
